import type { AppDB } from '../db/db'
import { newId, now } from '../db/db'
import { enqueue } from '../sync/outbox'
import {
  CLAIM_TYPES,
  type ArchivedDocument,
  type Claim,
  type ClaimEvent,
  type ClaimStatus,
  type ClaimType,
} from '../domain/claim-types'
import type { DocCategory, DocumentRecord } from '../domain/document-types'
import { canTransition, isCompleted, undoTarget, validateOutcome } from '../domain/claim-status'
import { claimTotal, recomputeClaimTotal } from './claim-totals'
import { discardBundle, purgeFiles } from './files-repo'
import {
  storeClaimFiles,
  type AddFilesResult,
  type DocumentDeps,
  type PickedFile,
} from './documents-repo'
import { t } from '../i18n'

export type ClaimResult = { ok: true; claim: Claim } | { ok: false; errors: Record<string, string> }
export type RepoResult = { ok: true } | { ok: false; errors: Record<string, string> }

/** Status groups of the claim list (claims.list.filter, claims.list.default-active, app-shell.home.summary). */
export const STATUS_GROUPS = {
  active: ['draft', 'ready', 'submitted', 'need_info', 'approved', 'partially_approved'],
  drafting: ['draft', 'ready'],
  inProgress: ['submitted', 'need_info', 'approved', 'partially_approved'],
  rejected: ['rejected'],
  done: ['paid'],
} as const satisfies Record<string, readonly ClaimStatus[]>
export type StatusGroup = keyof typeof STATUS_GROUPS

export interface ClaimInput {
  personId: string
  type: ClaimType
}

/** Fields the wizard and the detail may change. Status changes go through setStatus. */
export type ClaimPatch = Partial<
  Pick<
    Claim,
    | 'type'
    | 'treatmentDate'
    | 'facilityId'
    | 'facilityName'
    | 'reason'
    | 'daysOff'
    | 'admissionDate'
    | 'dischargeDate'
    | 'bank'
    | 'notApplicable'
    | 'diagnosis'
    | 'flags'
    | 'wizardStep'
    | 'supplementText'
  >
>

/** Columns written together with a status change (submission, outcome, originals). */
export type StatusFields = Partial<
  Pick<
    Claim,
    | 'supplementText'
    | 'submittedAt'
    | 'sentVia'
    | 'gmailThreadId'
    | 'approvedAmount'
    | 'rejectionReason'
    | 'originalsSubmittedAt'
    | 'bundleFileIds'
    | 'lastSubmittedFileIds'
  >
>

export interface EventInput {
  note?: string
  amount?: number | null
  /** Epoch ms of the event; defaults to now. */
  at?: number
}

export interface ClaimFilter {
  group?: StatusGroup
  status?: ClaimStatus
  personId?: string
}

const notFound = { id: 'error.claimNotFound' }
const locked = { status: 'error.claimLocked' }
const archivedError = { status: 'error.claimArchived' }
const notCompletedError = { status: 'error.claimNotCompleted' }

/** Device-only settings key of a claim's unsaved Gmail send (kept out of the outbox; read by send-claim.ts). */
export const unsavedKey = (claimId: string) => `gmailSentUnsaved:${claimId}`

/** Statuses in which the claim's own fields may change (draft and ready; a ready claim goes back to draft). */
const FIELDS_EDITABLE: readonly ClaimStatus[] = ['draft', 'ready']
/** need_info allows every field except the claim type (claim-submission.supplement.fields). */
const SUPPLEMENT_EDITABLE: ClaimStatus = 'need_info'
/** Statuses in which documents may be attached or returned. need_info allows adding photos for the supplement. */
const DOCUMENTS_EDITABLE: readonly ClaimStatus[] = ['draft', 'ready', 'need_info']

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

const definedOnly = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>

/**
 * True when the patch changes a real field of the claim (a value that differs). The wizard step and the supplement
 * text do not count: they never change the files built for the claim (design Decision 5).
 */
function changesBuiltFields(claim: Claim, changes: ClaimPatch): boolean {
  return (Object.keys(changes) as (keyof ClaimPatch)[]).some(
    (key) =>
      key !== 'wizardStep' &&
      key !== 'supplementText' &&
      JSON.stringify(claim[key]) !== JSON.stringify(changes[key]),
  )
}

/**
 * After a claim's documents changed, inside the same transaction: a need_info claim clears its built files and writes
 * the claim once (bundleFileIds []); any other claim only gets its total recomputed.
 */
async function afterDocumentsChanged(db: AppDB, claim: Claim, changed: boolean, t: number): Promise<void> {
  if (!changed || claim.status !== SUPPLEMENT_EDITABLE) {
    await recomputeClaimTotal(db, claim.id)
    return
  }
  const cleared = await discardBundle(db, claim, t)
  const totalClaimed = claimTotal(await db.documents.where('claimId').equals(claim.id).toArray())
  const next: Claim = { ...cleared, totalClaimed }
  await db.claims.put(next)
  await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claim.id, payload: next })
}

/** Rows written before the archive fields existed read them as null and []. */
function withArchiveDefaults(claim: Claim): Claim {
  return { ...claim, archivedAt: claim.archivedAt ?? null, archivedDocuments: claim.archivedDocuments ?? [] }
}

async function liveClaim(db: AppDB, id: string): Promise<Claim | undefined> {
  const claim = await db.claims.get(id)
  return claim && claim.deleted === 0 ? withArchiveDefaults(claim) : undefined
}

function validatePatch(patch: ClaimPatch): Record<string, string> {
  const errors: Record<string, string> = {}
  if (patch.type !== undefined && !(CLAIM_TYPES as readonly string[]).includes(patch.type)) {
    errors.type = 'error.claimTypeInvalid'
  }
  if (patch.treatmentDate !== undefined && !isIsoDate(patch.treatmentDate)) errors.treatmentDate = 'error.dateInvalid'
  if (patch.admissionDate !== undefined && patch.admissionDate !== null && !isIsoDate(patch.admissionDate)) {
    errors.admissionDate = 'error.dateInvalid'
  }
  if (patch.dischargeDate !== undefined && patch.dischargeDate !== null && !isIsoDate(patch.dischargeDate)) {
    errors.dischargeDate = 'error.dateInvalid'
  }
  if (patch.daysOff !== undefined && (!Number.isInteger(patch.daysOff) || patch.daysOff < 0)) {
    errors.daysOff = 'error.daysOffInvalid'
  }
  if (patch.wizardStep !== undefined && ![0, 1, 2, 3, 4, 5].includes(patch.wizardStep)) {
    errors.wizardStep = 'error.wizardStepInvalid'
  }
  return errors
}

/** Only employees can have an optical claim (claims.check.optical-dependent). */
const opticalNeedsEmployee = (type: ClaimType, memberType: string | undefined): boolean =>
  type === 'optical' && memberType !== 'employee'

/** Creates a draft for a live person. The treatment date starts at `today` and is replaced by the wizard. */
export async function createDraft(db: AppDB, input: ClaimInput, today: string): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.persons, db.outbox, async (): Promise<ClaimResult> => {
    const errors: Record<string, string> = {}
    if (!(CLAIM_TYPES as readonly string[]).includes(input.type)) errors.type = 'error.claimTypeInvalid'
    const person = await db.persons.get(input.personId)
    if (!person || person.deleted === 1) {
      errors.personId = 'error.personNotFound'
    } else if (opticalNeedsEmployee(input.type, person.memberType)) {
      errors.type = 'error.opticalEmployeeOnly'
    }
    if (!isIsoDate(today)) errors.treatmentDate = 'error.dateInvalid'
    if (Object.keys(errors).length > 0) return { ok: false, errors }

    const t = now()
    const claim: Claim = {
      id: newId(),
      personId: input.personId,
      type: input.type,
      status: 'draft',
      treatmentDate: today,
      facilityId: null,
      facilityName: '',
      reason: '',
      originalsSubmittedAt: null,
      daysOff: 0,
      admissionDate: null,
      dischargeDate: null,
      bank: null,
      notApplicable: [],
      diagnosis: null,
      flags: {},
      totalClaimed: 0,
      approvedAmount: null,
      rejectionReason: null,
      supplementText: null,
      submittedAt: null,
      bundleFileIds: [],
      wizardStep: 0,
      sentVia: null,
      gmailThreadId: null,
      lastSubmittedFileIds: [],
      archivedAt: null,
      archivedDocuments: [],
      updatedAt: t,
      deleted: 0,
    }
    await db.claims.put(claim)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claim.id, payload: claim })
    return { ok: true, claim }
  })
}

/** A single live claim, or undefined. */
export async function getClaim(db: AppDB, id: string): Promise<Claim | undefined> {
  return liveClaim(db, id)
}

/** Saves wizard answers. Queues `claim.upsert` in the same transaction as the write. */
export async function updateClaim(db: AppDB, id: string, patch: ClaimPatch): Promise<ClaimResult> {
  const errors = validatePatch(patch)
  if (Object.keys(errors).length > 0) return { ok: false, errors }

  return db.transaction('rw', db.claims, db.persons, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, id)
    if (!claim) return { ok: false, errors: notFound }

    const changes = definedOnly(patch)
    // A step move alone is not an edit, so it is allowed in every status.
    const fieldKeys = Object.keys(changes).filter((key) => key !== 'wizardStep')
    if (fieldKeys.length > 0 && !FIELDS_EDITABLE.includes(claim.status)) {
      if (claim.status !== SUPPLEMENT_EDITABLE) return { ok: false, errors: locked }
      if (changes.type !== undefined && changes.type !== claim.type) return { ok: false, errors: locked }
    }

    const type = changes.type ?? claim.type
    const person = await db.persons.get(claim.personId)
    if (opticalNeedsEmployee(type, person?.memberType)) return { ok: false, errors: { type: 'error.opticalEmployeeOnly' } }

    const t = now()
    let next: Claim = { ...claim, ...changes, updatedAt: t }
    if (claim.status === SUPPLEMENT_EDITABLE && changesBuiltFields(claim, changes)) {
      next = await discardBundle(db, next, t)
    }
    await db.claims.put(next)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: id, payload: next })
    return { ok: true, claim: next }
  })
}

/** Live claims, newest treatment date first, optionally filtered by status group, status or person. */
export async function listClaims(db: AppDB, filter: ClaimFilter = {}): Promise<Claim[]> {
  const statuses: readonly ClaimStatus[] | undefined = filter.group ? STATUS_GROUPS[filter.group] : undefined
  const rows = (await db.claims.filter((c) => c.deleted === 0).toArray()).map(withArchiveDefaults)
  return rows
    .filter((c) => statuses === undefined || (statuses as readonly string[]).includes(c.status))
    .filter((c) => filter.status === undefined || c.status === filter.status)
    .filter((c) => filter.personId === undefined || c.personId === filter.personId)
    .sort((a, b) => {
      if (a.treatmentDate !== b.treatmentDate) return a.treatmentDate < b.treatmentDate ? 1 : -1
      return b.updatedAt - a.updatedAt
    })
}

/** Live documents of the claim, oldest first (checklist order follows later). */
export async function listClaimDocuments(db: AppDB, claimId: string): Promise<DocumentRecord[]> {
  const rows = await db.documents.where('claimId').equals(claimId).toArray()
  return rows.filter((d) => d.deleted === 0).sort((a, b) => a.createdAt - b.createdAt)
}

/** Documents the claim can take: not attached to any other claim. Newest first. */
export async function pickableDocuments(db: AppDB, claimId: string): Promise<DocumentRecord[]> {
  const rows = await db.documents.filter((d) => d.deleted === 0 && (d.claimId === null || d.claimId === claimId)).toArray()
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * Attaches documents to a live claim. A document of another claim, or of another person, is refused and
 * nothing is attached. Recomputes the total in the same transaction.
 */
export async function attachDocuments(db: AppDB, claimId: string, documentIds: ReadonlyArray<string>): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.documents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (!DOCUMENTS_EDITABLE.includes(claim.status)) return { ok: false, errors: locked }

    const docs: DocumentRecord[] = []
    for (const id of new Set(documentIds)) {
      const doc = await db.documents.get(id)
      if (!doc || doc.deleted === 1) return { ok: false, errors: { documentId: 'error.documentNotFound' } }
      if (doc.claimId !== null && doc.claimId !== claimId) return { ok: false, errors: { documentId: 'error.documentInClaim' } }
      if (doc.personId !== null && doc.personId !== claim.personId) {
        return { ok: false, errors: { documentId: 'error.documentOtherPerson' } }
      }
      docs.push(doc)
    }

    const t = now()
    const moved = docs.filter((doc) => doc.claimId !== claimId)
    for (const doc of moved) {
      const next: DocumentRecord = { ...doc, claimId, updatedAt: t }
      await db.documents.put(next)
      await enqueue(db, { type: 'document.upsert', entity: 'document', entityId: doc.id, payload: next })
    }
    await afterDocumentsChanged(db, claim, moved.length > 0, t)
    return { ok: true, claim: (await liveClaim(db, claimId)) ?? claim }
  })
}

/**
 * Adds picked photos or PDFs to a claim that takes documents (draft, ready, need_info). Each file becomes a document of
 * the claim and of its insured person, written with its file in one transaction that checks the claim again.
 * Duplicates are checked within the claim only.
 */
export async function addClaimFiles(
  db: AppDB,
  claimId: string,
  files: ReadonlyArray<PickedFile>,
  input: { category: DocCategory; read?: boolean },
  deps?: DocumentDeps,
): Promise<AddFilesResult | { ok: false; errors: Record<string, string> }> {
  const claim = await liveClaim(db, claimId)
  if (!claim) return { ok: false, errors: notFound }
  if (!DOCUMENTS_EDITABLE.includes(claim.status)) return { ok: false, errors: locked }
  const gate = (stored: Claim | undefined) => {
    if (!stored || stored.deleted === 1) return notFound
    return DOCUMENTS_EDITABLE.includes(stored.status) ? null : locked
  }
  return storeClaimFiles(db, { id: claimId, gate }, files, { ...input, personId: claim.personId }, deps)
}

/** Returns documents of the claim to the library. Their fields and files stay as they are. */
export async function detachDocuments(db: AppDB, claimId: string, documentIds: ReadonlyArray<string>): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.documents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (!DOCUMENTS_EDITABLE.includes(claim.status)) return { ok: false, errors: locked }

    const docs: DocumentRecord[] = []
    for (const id of new Set(documentIds)) {
      const doc = await db.documents.get(id)
      if (!doc || doc.deleted === 1 || doc.claimId !== claimId) {
        return { ok: false, errors: { documentId: 'error.documentNotInClaim' } }
      }
      docs.push(doc)
    }

    const t = now()
    for (const doc of docs) {
      const next: DocumentRecord = { ...doc, claimId: null, updatedAt: t }
      await db.documents.put(next)
      await enqueue(db, { type: 'document.upsert', entity: 'document', entityId: doc.id, payload: next })
    }
    await afterDocumentsChanged(db, claim, docs.length > 0, t)
    return { ok: true, claim: (await liveClaim(db, claimId)) ?? claim }
  })
}

/**
 * Removes documents from a claim that takes documents: each document is soft-deleted and its files are purged
 * (bytes emptied), in one transaction that checks the claim again. Built files of a need_info claim are discarded.
 * A document that is not live in this claim refuses the whole request, nothing is written.
 */
export async function removeClaimDocuments(db: AppDB, claimId: string, documentIds: ReadonlyArray<string>): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.documents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (!DOCUMENTS_EDITABLE.includes(claim.status)) return { ok: false, errors: locked }

    const docs: DocumentRecord[] = []
    for (const id of new Set(documentIds)) {
      const doc = await db.documents.get(id)
      if (!doc || doc.deleted === 1 || doc.claimId !== claimId) {
        return { ok: false, errors: { documentId: 'error.documentNotInClaim' } }
      }
      docs.push(doc)
    }

    const t = now()
    for (const doc of docs) {
      await purgeFiles(db, doc.fileIds, t)
      const next: DocumentRecord = { ...doc, deleted: 1, updatedAt: t }
      await db.documents.put(next)
      await enqueue(db, { type: 'document.delete', entity: 'document', entityId: doc.id, payload: { id: doc.id } })
    }
    await afterDocumentsChanged(db, claim, docs.length > 0, t)
    return { ok: true, claim: (await liveClaim(db, claimId)) ?? claim }
  })
}

/**
 * Soft-deletes a draft with its documents and their files; one op is queued per change. Only drafts can be deleted.
 */
export async function deleteDraft(db: AppDB, claimId: string): Promise<RepoResult> {
  return db.transaction('rw', db.claims, db.documents, db.files, db.outbox, async (): Promise<RepoResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (claim.submittedAt !== null) return { ok: false, errors: { status: 'error.claimSent' } }
    if (claim.status !== 'draft') return { ok: false, errors: { status: 'error.notDraft' } }

    const t = now()
    const attached = (await db.documents.where('claimId').equals(claimId).toArray()).filter((d) => d.deleted === 0)
    for (const doc of attached) {
      await purgeFiles(db, doc.fileIds, t)
      const next: DocumentRecord = { ...doc, deleted: 1, updatedAt: t }
      await db.documents.put(next)
      await enqueue(db, { type: 'document.delete', entity: 'document', entityId: doc.id, payload: { id: doc.id } })
    }
    await purgeFiles(db, claim.bundleFileIds, t)

    await db.claims.put({ ...claim, deleted: 1, updatedAt: t })
    await enqueue(db, { type: 'claim.delete', entity: 'claim', entityId: claimId, payload: { id: claimId } })
    return { ok: true }
  })
}

/**
 * Bytes and count a claim's live documents and built files hold (for the archive and delete confirmations).
 * Files are counted once each; tombstones count nothing.
 */
export async function claimStorage(db: AppDB, claimId: string): Promise<{ documents: number; bytes: number }> {
  const docs = await listClaimDocuments(db, claimId)
  const claim = await db.claims.get(claimId)
  const ids = new Set<string>([
    ...docs.flatMap((d) => d.fileIds),
    ...(claim?.bundleFileIds ?? []),
    ...(claim?.lastSubmittedFileIds ?? []),
  ])
  let bytes = 0
  for (const id of ids) {
    const file = await db.files.get(id)
    if (file && file.deleted === 0) bytes += file.bytes
  }
  return { documents: docs.length, bytes }
}

/**
 * Archives a completed claim (paid or rejected; design Decision 9). One transaction: the live documents are snapshotted
 * into archivedDocuments, soft-deleted and their files purged; the built and last-submitted files are purged and the
 * lists cleared; the device-only unsaved Gmail marker is removed. Every other field and every event stays.
 * Nothing is reversible. A claim that is not completed, or already archived, writes nothing.
 */
export async function archiveClaim(db: AppDB, claimId: string): Promise<ClaimResult> {
  return db.transaction(
    'rw',
    db.claims,
    db.documents,
    db.files,
    db.settings,
    db.outbox,
    async (): Promise<ClaimResult> => {
      const claim = await liveClaim(db, claimId)
      if (!claim) return { ok: false, errors: notFound }
      if (!isCompleted(claim)) return { ok: false, errors: notCompletedError }
      if (claim.archivedAt !== null) return { ok: false, errors: archivedError }

      const t = now()
      const docs = await listClaimDocuments(db, claimId)
      const archivedDocuments: ArchivedDocument[] = docs.map((d) => ({
        category: d.category,
        docDate: d.docDate,
        amount: d.amount,
        amountConfirmed: d.amountConfirmed,
      }))
      const next: Claim = {
        ...claim,
        bundleFileIds: [],
        lastSubmittedFileIds: [],
        archivedAt: t,
        archivedDocuments,
        updatedAt: t,
      }
      await db.claims.put(next)
      await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claimId, payload: next })

      for (const doc of docs) {
        await purgeFiles(db, doc.fileIds, t)
        const removed: DocumentRecord = { ...doc, deleted: 1, updatedAt: t }
        await db.documents.put(removed)
        await enqueue(db, { type: 'document.delete', entity: 'document', entityId: doc.id, payload: { id: doc.id } })
      }
      await purgeFiles(db, claim.bundleFileIds, t)
      await purgeFiles(db, claim.lastSubmittedFileIds, t)
      await db.settings.delete(unsavedKey(claimId))
      return { ok: true, claim: next }
    },
  )
}

/**
 * Deletes a completed claim (paid or rejected, archived or not; design Decision 10). One transaction: live documents
 * are soft-deleted and their files purged; the bundle and last-submitted files are purged; every live event is
 * soft-deleted; the claim is soft-deleted; the device-only unsaved Gmail marker is removed. Queues claim.delete,
 * claimEvent.delete, document.delete and file.delete. A claim that is not completed writes nothing.
 */
export async function deleteCompletedClaim(db: AppDB, claimId: string): Promise<RepoResult> {
  return db.transaction(
    'rw',
    [db.claims, db.claimEvents, db.documents, db.files, db.settings, db.outbox],
    async (): Promise<RepoResult> => {
      const claim = await liveClaim(db, claimId)
      if (!claim) return { ok: false, errors: notFound }
      if (!isCompleted(claim)) return { ok: false, errors: notCompletedError }

      const t = now()
      for (const doc of await listClaimDocuments(db, claimId)) {
        await purgeFiles(db, doc.fileIds, t)
        await db.documents.put({ ...doc, deleted: 1, updatedAt: t })
        await enqueue(db, { type: 'document.delete', entity: 'document', entityId: doc.id, payload: { id: doc.id } })
      }
      await purgeFiles(db, claim.bundleFileIds, t)
      await purgeFiles(db, claim.lastSubmittedFileIds, t)

      const events = (await db.claimEvents.where('claimId').equals(claimId).toArray()).filter((e) => e.deleted === 0)
      for (const event of events) {
        await db.claimEvents.put({ ...event, deleted: 1, updatedAt: t })
        await enqueue(db, { type: 'claimEvent.delete', entity: 'claimEvent', entityId: event.id, payload: { id: event.id } })
      }

      await db.claims.put({ ...claim, deleted: 1, updatedAt: t })
      await enqueue(db, { type: 'claim.delete', entity: 'claim', entityId: claimId, payload: { id: claimId } })
      await db.settings.delete(unsavedKey(claimId))
      return { ok: true }
    },
  )
}

/**
 * Moves a claim to a new status and stores a claimEvents entry, with the claim's fields written
 * together. Queues `claim.upsert` and `claimEvent.upsert` in the same transaction.
 */
export async function setStatus(
  db: AppDB,
  claimId: string,
  status: ClaimStatus,
  fields: StatusFields = {},
  event: EventInput = {},
): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.claimEvents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (claim.archivedAt !== null) return { ok: false, errors: archivedError }
    if (!canTransition(claim.status, status)) return { ok: false, errors: { status: 'error.statusTransitionInvalid' } }

    // Approved without an amount is approved for the whole claim total (claim-tracking.status.approved-auto).
    const given = fields.approvedAmount !== undefined ? fields.approvedAmount : claim.approvedAmount
    const amount = status === 'approved' && given === null ? claim.totalClaimed : given
    const reason = fields.rejectionReason !== undefined ? fields.rejectionReason : claim.rejectionReason
    const outcome = validateOutcome(status, amount, claim.totalClaimed, reason)
    if (outcome) return { ok: false, errors: { [outcome.field]: outcome.code } }

    const t = now()
    let next: Claim = { ...claim, ...definedOnly(fields), approvedAmount: amount, status, updatedAt: t }
    // A claim recorded as need_info asks for new files: the files built before are stale (design Decision 5).
    if (status === SUPPLEMENT_EDITABLE) next = await discardBundle(db, next, t)
    await db.claims.put(next)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claimId, payload: next })

    const entry: ClaimEvent = {
      id: newId(),
      claimId,
      at: event.at ?? t,
      status,
      note: event.note ?? '',
      amount: event.amount ?? (status === 'approved' ? amount : null),
      updatedAt: t,
      deleted: 0,
    }
    await db.claimEvents.put(entry)
    await enqueue(db, { type: 'claimEvent.upsert', entity: 'claimEvent', entityId: entry.id, payload: entry })
    return { ok: true, claim: next }
  })
}

/**
 * Reopens a rejected claim for a new submission: status draft at the check step (wizardStep 2). The bundle is
 * discarded (design Decision 5). rejectionReason, submittedAt, lastSubmittedFileIds and originalsSubmittedAt stay.
 * Writes the claim, the draft event and the file.delete ops in one transaction.
 */
export async function reopenClaim(db: AppDB, claimId: string): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.claimEvents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (claim.archivedAt !== null) return { ok: false, errors: archivedError }
    if (claim.status !== 'rejected') {
      return { ok: false, errors: { status: 'error.statusTransitionInvalid' } }
    }

    const t0 = now()
    const cleared = await discardBundle(db, claim, t0)
    const next: Claim = { ...cleared, status: 'draft', wizardStep: 2, updatedAt: t0 }
    await db.claims.put(next)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claimId, payload: next })

    const entry: ClaimEvent = {
      id: newId(),
      claimId,
      at: t0,
      status: 'draft',
      note: t('claim.reapply.noteEvent'),
      amount: null,
      updatedAt: t0,
      deleted: 0,
    }
    await db.claimEvents.put(entry)
    await enqueue(db, { type: 'claimEvent.upsert', entity: 'claimEvent', entityId: entry.id, payload: entry })
    return { ok: true, claim: next }
  })
}

/**
 * Undoes the latest recorded outcome (design Decision 1). The claim returns to the status before it with
 * approvedAmount and rejectionReason restored from the event that entered that status; the mistaken event is
 * soft-deleted. Claim and event are written, and their ops queued, in one transaction.
 */
export async function undoOutcome(db: AppDB, claimId: string): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.claimEvents, db.files, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (claim.archivedAt !== null) return { ok: false, errors: archivedError }

    const events = (await db.claimEvents.where('claimId').equals(claimId).toArray()).sort(
      (a, b) => a.at - b.at || a.updatedAt - b.updatedAt,
    )
    const target = undoTarget(claim.status, events)
    const mistaken = target ? events.find((e) => e.id === target.eventId) : undefined
    if (!target || !mistaken) return { ok: false, errors: { status: 'error.undoUnavailable' } }

    const t = now()
    let next: Claim = {
      ...claim,
      status: target.previous,
      approvedAmount: target.approvedAmount,
      rejectionReason: target.rejectionReason,
      updatedAt: t,
    }
    // Back to need_info: the files built for the rejected outcome are stale (design Decision 5).
    if (target.previous === SUPPLEMENT_EDITABLE) next = await discardBundle(db, next, t)
    await db.claims.put(next)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claimId, payload: next })

    const removed: ClaimEvent = { ...mistaken, deleted: 1, updatedAt: t }
    await db.claimEvents.put(removed)
    await enqueue(db, { type: 'claimEvent.upsert', entity: 'claimEvent', entityId: removed.id, payload: removed })
    return { ok: true, claim: next }
  })
}

/** Status history of a claim, oldest first. */
export async function listClaimEvents(db: AppDB, claimId: string): Promise<ClaimEvent[]> {
  const rows = await db.claimEvents.where('claimId').equals(claimId).toArray()
  return rows.filter((e) => e.deleted === 0).sort((a, b) => a.at - b.at || a.updatedAt - b.updatedAt)
}

/** Statuses after the claim was sent; the originals can only be recorded for a sent claim. */
const SENT_STATUSES: readonly ClaimStatus[] = ['submitted', 'need_info', 'approved', 'partially_approved', 'rejected', 'paid']

/**
 * Records the day the paper originals were handed in (inpatient and maternity). The status stays as it is; the
 * claim and one claimEvents entry with `note` are written in one transaction with their ops.
 */
export async function recordOriginals(db: AppDB, claimId: string, at: number, note: string): Promise<ClaimResult> {
  return db.transaction('rw', db.claims, db.claimEvents, db.outbox, async (): Promise<ClaimResult> => {
    const claim = await liveClaim(db, claimId)
    if (!claim) return { ok: false, errors: notFound }
    if (!SENT_STATUSES.includes(claim.status)) return { ok: false, errors: { status: 'error.notSent' } }

    const t = now()
    const next: Claim = { ...claim, originalsSubmittedAt: at, updatedAt: t }
    await db.claims.put(next)
    await enqueue(db, { type: 'claim.upsert', entity: 'claim', entityId: claimId, payload: next })

    const entry: ClaimEvent = {
      id: newId(),
      claimId,
      at,
      status: claim.status,
      note,
      amount: null,
      updatedAt: t,
      deleted: 0,
    }
    await db.claimEvents.put(entry)
    await enqueue(db, { type: 'claimEvent.upsert', entity: 'claimEvent', entityId: entry.id, payload: entry })
    return { ok: true, claim: next }
  })
}
