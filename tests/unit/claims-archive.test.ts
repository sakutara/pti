import { describe, it, expect, afterEach, afterAll, beforeEach, vi } from 'vitest'
import Dexie from 'dexie'
import { Blob as NodeBlob } from 'node:buffer'
import { AppDB } from '../../src/db/db'
import type { Person, StoredFile } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Claim, ClaimEvent, ClaimStatus } from '../../src/domain/claim-types'
import {
  archiveClaim,
  claimStorage,
  createDraft,
  deleteCompletedClaim,
  reopenClaim,
  setStatus,
  undoOutcome,
} from '../../src/data/claims-repo'
import { exportBackup, importBackup } from '../../src/data/backup'
import { createSyncEngine } from '../../src/sync/sync-engine'
import type { SyncAdapter } from '../../src/sync/adapters'
import type { OutboxOp } from '../../src/sync/outbox'
import { setOnline } from '../setup'

// fake-indexeddb keeps Node's native Blob intact (same swap as the other repo tests).
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

const TODAY = '2026-11-26'
const HOLDER = 'person-holder'
const CHILD = 'person-child'
const NOT_COMPLETED: ClaimStatus[] = ['draft', 'ready', 'submitted', 'need_info', 'approved', 'partially_approved']

const opened: AppDB[] = []
const names: string[] = []

function freshDb() {
  const name = 't-' + crypto.randomUUID()
  names.push(name)
  const db = new AppDB(name)
  opened.push(db)
  return db
}

afterEach(async () => {
  for (const db of opened.splice(0)) db.close()
  for (const name of names.splice(0)) await Dexie.delete(name)
})

beforeEach(() => setOnline(true))

function person(id: string, overrides: Partial<Person> = {}): Person {
  return {
    id,
    accountId: 'account-1',
    role: 'holder',
    relation: 'self',
    memberType: 'employee',
    fullName: 'Nguyen Van A',
    dateOfBirth: '1990-01-01',
    idNumber: null,
    phone: null,
    email: null,
    address: null,
    employeeCode: null,
    jobTitle: null,
    tier: 1,
    policyholderName: null,
    contractCode: null,
    cardNumber: null,
    cardValidFrom: null,
    cardValidTo: null,
    cardFrontFileId: null,
    cardBackFileId: null,
    bank: null,
    updatedAt: 1,
    deleted: 0,
    ...overrides,
  }
}

async function seedPersons(db: AppDB) {
  await db.persons.put(person(HOLDER))
  await db.persons.put(
    person(CHILD, { role: 'dependent', relation: 'child', memberType: 'sponsored', fullName: 'Nguyen Thi B' }),
  )
}

function document(id: string, overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id,
    personId: HOLDER,
    claimId: null,
    category: 'invoice',
    fileIds: [],
    docDate: '2026-11-20',
    amount: 300000,
    amountSource: 'manual',
    amountConfirmed: true,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
    ...overrides,
  }
}

function file(id: string, ownerType: StoredFile['ownerType'], ownerId: string, bytes: number, kind: StoredFile['kind'] = 'document'): StoredFile {
  return {
    id,
    ownerType,
    ownerId,
    kind,
    mime: 'image/jpeg',
    blob: new NodeBlob(['x'.repeat(bytes)], { type: 'image/jpeg' }) as unknown as Blob,
    bytes,
    sha256: 'abc',
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
  }
}

function claimEvent(id: string, claimId: string, status: ClaimStatus, at: number, amount: number | null): ClaimEvent {
  return { id, claimId, at, status, note: '', amount, updatedAt: at, deleted: 0 }
}

async function newDraft(db: AppDB, personId = HOLDER): Promise<Claim> {
  const result = await createDraft(db, { personId, type: 'outpatient' }, TODAY)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.claim
}

/**
 * A claim in the given status with 4 live documents (6 files), 2 bundle files (b-*) and 2 last-submitted files (s-*)
 * that are distinct from the bundle files, plus its events and a device-only
 * unsaved Gmail marker. The outbox is cleared so that later assertions see only the archive's own ops.
 */
async function seedClaim(db: AppDB, status: ClaimStatus, overrides: Partial<Claim> = {}): Promise<Claim> {
  const draft = await newDraft(db)
  const claim: Claim = {
    ...draft,
    status,
    treatmentDate: '2026-11-20',
    facilityName: 'Phòng khám ABC',
    reason: 'khám tổng quát',
    daysOff: 2,
    totalClaimed: 750000,
    approvedAmount: status === 'approved' ? 750000 : null,
    bundleFileIds: ['b-1', 'b-2'],
    lastSubmittedFileIds: ['s-1', 's-2'],
    submittedAt: 100,
    sentVia: 'gmail',
    gmailThreadId: 'thread-1',
    ...overrides,
  }
  await db.claims.put(claim)
  await db.claimEvents.bulkPut([
    claimEvent('ev-1', claim.id, 'submitted', 100, null),
    claimEvent('ev-2', claim.id, status, 200, null),
  ])
  await db.documents.bulkPut([
    document('doc-1', { claimId: claim.id, fileIds: ['f-1', 'f-2'], category: 'invoice', amount: 300000, docDate: '2026-11-15', createdAt: 1 }),
    document('doc-2', { claimId: claim.id, fileIds: ['f-3', 'f-4'], category: 'invoice-breakdown', amount: null, amountConfirmed: false, docDate: null, createdAt: 2 }),
    document('doc-3', { claimId: claim.id, fileIds: ['f-5'], category: 'invoice', amount: 250000, docDate: '2026-11-18', createdAt: 3 }),
    document('doc-4', { claimId: claim.id, fileIds: ['f-6'], category: 'invoice', amount: 200000, docDate: '2026-11-20', createdAt: 4 }),
  ])
  await db.files.bulkPut([
    file('f-1', 'document', 'doc-1', 100),
    file('f-2', 'document', 'doc-1', 100),
    file('f-3', 'document', 'doc-2', 100),
    file('f-4', 'document', 'doc-2', 100),
    file('f-5', 'document', 'doc-3', 100),
    file('f-6', 'document', 'doc-4', 100),
    file('b-1', 'claim', claim.id, 50, 'bundle'),
    file('b-2', 'claim', claim.id, 50, 'bundle'),
    file('s-1', 'claim', claim.id, 50, 'bundle'),
    file('s-2', 'claim', claim.id, 50, 'bundle'),
  ])
  await db.settings.put({ key: `gmailSentUnsaved:${claim.id}`, value: { threadId: 'thread-1', at: 5 }, updatedAt: 5 })
  await db.outbox.clear()
  return claim
}

/** Every table with file blobs reduced to their metadata and size, so that a whole-database comparison is exact. */
async function snapshot(db: AppDB): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const table of db.tables) {
    const rows = await table.toArray()
    out[table.name] =
      table.name === 'files'
        ? (rows as StoredFile[]).map(({ blob, ...meta }) => ({ ...meta, size: blob.size }))
        : rows
  }
  return out
}

async function outboxTypes(db: AppDB): Promise<string[]> {
  return (await db.outbox.orderBy('createdAt').toArray()).map((op) => op.type)
}

describe('claim-tracking.archive: archiving a completed claim', () => {
  it('claim-tracking.archive.run: archives a paid claim, deletes its documents and files and keeps every other field and event', async () => {
    const db = freshDb()
    await seedPersons(db)
    const before = await seedClaim(db, 'paid', { approvedAmount: 750000 })
    const eventsBefore = await db.claimEvents.toArray()

    const result = await archiveClaim(db, before.id)
    expect(result.ok).toBe(true)

    const after = await db.claims.get(before.id)
    expect(after).toMatchObject({
      archivedAt: expect.any(Number),
      bundleFileIds: [],
      lastSubmittedFileIds: [],
      archivedDocuments: [
        { category: 'invoice', docDate: '2026-11-15', amount: 300000, amountConfirmed: true },
        { category: 'invoice-breakdown', docDate: null, amount: null, amountConfirmed: false },
        { category: 'invoice', docDate: '2026-11-18', amount: 250000, amountConfirmed: true },
        { category: 'invoice', docDate: '2026-11-20', amount: 200000, amountConfirmed: true },
      ],
      type: before.type,
      treatmentDate: before.treatmentDate,
      facilityName: 'Phòng khám ABC',
      reason: 'khám tổng quát',
      daysOff: 2,
      totalClaimed: 750000,
      approvedAmount: 750000,
      status: 'paid',
      submittedAt: 100,
      gmailThreadId: 'thread-1',
    })

    // The 4 documents are soft-deleted and kept as tombstones; their 6 files are soft-deleted and emptied.
    const docs = await db.documents.where('claimId').equals(before.id).toArray()
    expect(docs).toHaveLength(4)
    expect(docs.every((d) => d.deleted === 1)).toBe(true)
    const docFiles = await db.files.bulkGet(['f-1', 'f-2', 'f-3', 'f-4', 'f-5', 'f-6'])
    expect(docFiles.every((f) => f?.deleted === 1 && f.bytes === 0 && f.blob.size === 0)).toBe(true)
    // The bundle files and the last-submitted files are distinct sets; each set is purged on its own.
    const bundleFiles = await db.files.bulkGet(['b-1', 'b-2'])
    expect(bundleFiles.every((f) => f?.deleted === 1 && f.bytes === 0 && f.blob.size === 0)).toBe(true)
    const submittedFiles = await db.files.bulkGet(['s-1', 's-2'])
    expect(submittedFiles.every((f) => f?.deleted === 1 && f.bytes === 0 && f.blob.size === 0)).toBe(true)

    // Events are untouched.
    expect(await db.claimEvents.toArray()).toEqual(eventsBefore)
    // The unsaved Gmail marker of this claim is removed.
    expect(await db.settings.get(`gmailSentUnsaved:${before.id}`)).toBeUndefined()
    // One claim.upsert, one document.delete per document, one file.delete per file.
    const types = await outboxTypes(db)
    expect(types.filter((t) => t === 'claim.upsert')).toHaveLength(1)
    expect(types.filter((t) => t === 'document.delete')).toHaveLength(4)
    expect(types.filter((t) => t === 'file.delete')).toHaveLength(10)
  })

  it('claim-tracking.archive.run: claimStorage reports the documents and bytes of a claim before it is archived and none after', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')

    // 6 document files of 100 bytes and 4 built files (2 bundle, 2 last-submitted) of 50 bytes.
    expect(await claimStorage(db, claim.id)).toEqual({ documents: 4, bytes: 800 })

    await archiveClaim(db, claim.id)
    expect(await claimStorage(db, claim.id)).toEqual({ documents: 0, bytes: 0 })
  })

  it.each(NOT_COMPLETED)(
    'claim-tracking.archive.not-completed: archiving a claim in %s returns error.claimNotCompleted and writes nothing',
    async (status) => {
      const db = freshDb()
      await seedPersons(db)
      const claim = await seedClaim(db, status)
      const before = await snapshot(db)

      const result = await archiveClaim(db, claim.id)
      expect(result).toEqual({ ok: false, errors: { status: 'error.claimNotCompleted' } })

      expect(await snapshot(db)).toEqual(before)
      expect(await db.outbox.count()).toBe(0)
      expect((await db.claims.get(claim.id))?.archivedAt).toBeNull()
    },
  )

  it('claim-tracking.archive.twice: archiving an archived claim again returns error.claimArchived and writes nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'rejected', { rejectionReason: 'hồ sơ thiếu' })
    expect((await archiveClaim(db, claim.id)).ok).toBe(true)
    const archivedDocuments = (await db.claims.get(claim.id))?.archivedDocuments
    const before = await snapshot(db)

    const again = await archiveClaim(db, claim.id)
    expect(again).toEqual({ ok: false, errors: { status: 'error.claimArchived' } })

    expect(await snapshot(db)).toEqual(before)
    expect((await db.claims.get(claim.id))?.archivedDocuments).toEqual(archivedDocuments)
  })

  it('claim-tracking.archive.scope: archiving a paid claim leaves the other claim of the person, its files and the card file unchanged, bytes included', async () => {
    const db = freshDb()
    await seedPersons(db)
    await db.persons.put(person(HOLDER, { cardFrontFileId: 'card-1' }))
    await db.files.put(file('card-1', 'person', HOLDER, 80, 'card-front'))
    const paid = await seedClaim(db, 'paid')
    const other = await seedClaim(db, 'draft', { bundleFileIds: [], lastSubmittedFileIds: [], submittedAt: null, sentVia: null })
    await db.documents.put(document('doc-other', { claimId: other.id, fileIds: ['o-1'], createdAt: 9 }))
    await db.files.put(file('o-1', 'document', 'doc-other', 120))
    await db.outbox.clear()

    const otherBefore = {
      claim: await db.claims.get(other.id),
      docs: await db.documents.where('claimId').equals(other.id).toArray(),
      files: (await db.files.bulkGet(['o-1', 'card-1'])).map((f) => f && { ...f, blob: undefined, size: f.blob.size }),
      cardBytes: await (await db.files.get('card-1'))?.blob.text(),
    }
    expect(otherBefore.files[1]?.bytes).toBe(80)
    expect(otherBefore.files[0]?.bytes).toBe(120)

    expect((await archiveClaim(db, paid.id)).ok).toBe(true)

    expect(await db.claims.get(other.id)).toEqual(otherBefore.claim)
    expect(await db.documents.where('claimId').equals(other.id).toArray()).toEqual(otherBefore.docs)
    const filesAfter = (await db.files.bulkGet(['o-1', 'card-1'])).map((f) => f && { ...f, blob: undefined, size: f.blob.size })
    expect(filesAfter).toEqual(otherBefore.files)
    expect(await (await db.files.get('card-1'))?.blob.text()).toBe(otherBefore.cardBytes)
    // Only the paid claim's ops were queued.
    const ops = await db.outbox.toArray()
    expect(ops.every((op) => op.entityId !== other.id && op.entityId !== 'o-1' && op.entityId !== 'card-1')).toBe(true)
  })

  it('claim-tracking.archive.read-only: an archived rejected claim refuses reopen, undo and status change with error.claimArchived and writes nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'rejected', { rejectionReason: 'hồ sơ thiếu' })
    expect((await archiveClaim(db, claim.id)).ok).toBe(true)
    const before = await snapshot(db)

    expect(await reopenClaim(db, claim.id)).toEqual({ ok: false, errors: { status: 'error.claimArchived' } })
    expect(await undoOutcome(db, claim.id)).toEqual({ ok: false, errors: { status: 'error.claimArchived' } })
    expect(await setStatus(db, claim.id, 'paid')).toEqual({ ok: false, errors: { status: 'error.claimArchived' } })

    expect(await snapshot(db)).toEqual(before)
  })

  it('claim-tracking.archive.old-backup: restoring a backup made before the archive keeps the claim archived and its documents and files deleted with bytes 0', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')
    const backup = (await exportBackup(db)).blob

    expect((await archiveClaim(db, claim.id)).ok).toBe(true)
    await importBackup(db, backup)

    expect((await db.claims.get(claim.id))?.archivedAt).not.toBeNull()
    const docs = await db.documents.where('claimId').equals(claim.id).toArray()
    expect(docs).toHaveLength(4)
    expect(docs.every((d) => d.deleted === 1)).toBe(true)
    const files = await db.files.bulkGet(['f-1', 'f-2', 'f-3', 'f-4', 'f-5', 'f-6', 'b-1', 'b-2', 's-1', 's-2'])
    expect(files.every((f) => f?.deleted === 1 && f.bytes === 0)).toBe(true)
  })

  it('claim-tracking.archive.offline: archiving offline queues one claim.upsert, one document.delete per document and one file.delete per file in the same transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')

    setOnline(false)
    expect((await archiveClaim(db, claim.id)).ok).toBe(true)

    const types = await outboxTypes(db)
    expect(types).toHaveLength(15)
    expect(types.filter((t) => t === 'claim.upsert')).toHaveLength(1)
    expect(types.filter((t) => t === 'document.delete')).toHaveLength(4)
    expect(types.filter((t) => t === 'file.delete')).toHaveLength(10)
    const claimOps = await db.outbox.filter((op) => op.type === 'claim.upsert').toArray()
    expect(claimOps).toEqual([expect.objectContaining({ entity: 'claim', entityId: claim.id })])
  })

  it('claim-tracking.archive.offline: a failing outbox write leaves the claim, its documents and files untouched', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')
    const before = await snapshot(db)

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(archiveClaim(db, claim.id)).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect(await snapshot(db)).toEqual(before)
  })

  it('claim-tracking.archive.resync: a claim archived offline has its ops flushed and the outbox emptied', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    const engine = createSyncEngine(db, adapter)
    await engine.flush()
    pushed.length = 0

    setOnline(false)
    expect((await archiveClaim(db, claim.id)).ok).toBe(true)
    expect(await db.outbox.count()).toBe(15)

    setOnline(true)
    await engine.flush()
    expect(await db.outbox.count()).toBe(0)
    expect(pushed.flat()).toHaveLength(15)
  })
})

describe('claim-tracking.delete-completed: deleting a completed claim', () => {
  it('claim-tracking.delete-completed.run: deletes a paid claim with its documents, events and files and keeps every other field', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid', { approvedAmount: 750000 })
    // The scenario's claim has 3 documents (5 files) and 4 events.
    await db.documents.delete('doc-4')
    await db.files.delete('f-6')
    await db.claimEvents.bulkPut([
      claimEvent('ev-3', claim.id, 'paid', 300, null),
      claimEvent('ev-4', claim.id, 'paid', 400, null),
    ])
    const eventsBefore = await db.claimEvents.toArray()

    const result = await deleteCompletedClaim(db, claim.id)
    expect(result).toEqual({ ok: true })

    // The claim is a tombstone; every other field stays as it was.
    expect(await db.claims.get(claim.id)).toEqual({ ...claim, deleted: 1, updatedAt: expect.any(Number) })
    // The 4 events are tombstones with their other fields unchanged.
    const events = await db.claimEvents.toArray()
    expect(events.map((e) => ({ ...e, deleted: 0, updatedAt: 0 }))).toEqual(
      eventsBefore.map((e) => ({ ...e, deleted: 0, updatedAt: 0 })),
    )
    expect(events.every((e) => e.deleted === 1)).toBe(true)
    // The 3 documents are tombstones and their 5 files are emptied.
    const docs = await db.documents.where('claimId').equals(claim.id).toArray()
    expect(docs).toHaveLength(3)
    expect(docs.every((d) => d.deleted === 1)).toBe(true)
    const docFiles = await db.files.bulkGet(['f-1', 'f-2', 'f-3', 'f-4', 'f-5'])
    expect(docFiles.every((f) => f?.deleted === 1 && f.bytes === 0 && f.blob.size === 0)).toBe(true)
    // The bundle files and the last-submitted files are purged too.
    const claimFiles = await db.files.bulkGet(['b-1', 'b-2', 's-1', 's-2'])
    expect(claimFiles.every((f) => f?.deleted === 1 && f.bytes === 0 && f.blob.size === 0)).toBe(true)
    // The unsaved Gmail marker of this claim is removed.
    expect(await db.settings.get(`gmailSentUnsaved:${claim.id}`)).toBeUndefined()
    // One claim.delete, one claimEvent.delete per event, one document.delete per document, one file.delete per file.
    const types = await outboxTypes(db)
    expect(types.filter((t) => t === 'claim.delete')).toHaveLength(1)
    expect(types.filter((t) => t === 'claimEvent.delete')).toHaveLength(4)
    expect(types.filter((t) => t === 'document.delete')).toHaveLength(3)
    expect(types.filter((t) => t === 'file.delete')).toHaveLength(9)
  })

  it('claim-tracking.delete-completed.archived: deletes an archived rejected claim and its events', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'rejected', { rejectionReason: 'hồ sơ thiếu' })
    expect((await archiveClaim(db, claim.id)).ok).toBe(true)
    const eventsBefore = await db.claimEvents.toArray()
    await db.outbox.clear()

    expect(await deleteCompletedClaim(db, claim.id)).toEqual({ ok: true })

    expect((await db.claims.get(claim.id))?.deleted).toBe(1)
    const events = await db.claimEvents.toArray()
    expect(events.every((e) => e.deleted === 1)).toBe(true)
    expect(events.map((e) => ({ ...e, deleted: 0, updatedAt: 0 }))).toEqual(
      eventsBefore.map((e) => ({ ...e, deleted: 0, updatedAt: 0 })),
    )
    const types = await outboxTypes(db)
    expect(types.filter((t) => t === 'claim.delete')).toHaveLength(1)
    expect(types.filter((t) => t === 'claimEvent.delete')).toHaveLength(2)
    expect(types.filter((t) => t === 'document.delete')).toHaveLength(0)
    expect(types.filter((t) => t === 'file.delete')).toHaveLength(0)
  })

  it.each(NOT_COMPLETED)(
    'claim-tracking.delete-completed.not-completed: deleting a claim in %s returns error.claimNotCompleted and writes nothing',
    async (status) => {
      const db = freshDb()
      await seedPersons(db)
      const claim = await seedClaim(db, status)
      const before = await snapshot(db)

      const result = await deleteCompletedClaim(db, claim.id)
      expect(result).toEqual({ ok: false, errors: { status: 'error.claimNotCompleted' } })

      expect(await snapshot(db)).toEqual(before)
      expect(await db.outbox.count()).toBe(0)
      expect((await db.claims.get(claim.id))?.deleted).toBe(0)
    },
  )

  it('claim-tracking.delete-completed.scope: deleting a paid claim leaves the other claim of the person, its files and the card file unchanged, bytes included', async () => {
    const db = freshDb()
    await seedPersons(db)
    await db.persons.put(person(HOLDER, { cardFrontFileId: 'card-1' }))
    await db.files.put(file('card-1', 'person', HOLDER, 80, 'card-front'))
    const paid = await seedClaim(db, 'paid')
    const other = await seedClaim(db, 'draft', { bundleFileIds: [], lastSubmittedFileIds: [], submittedAt: null, sentVia: null })
    await db.documents.put(document('doc-other', { claimId: other.id, fileIds: ['o-1'], createdAt: 9 }))
    await db.files.put(file('o-1', 'document', 'doc-other', 120))
    await db.claimEvents.put(claimEvent('ev-other', other.id, 'draft', 150, null))
    await db.outbox.clear()

    const otherBefore = {
      claim: await db.claims.get(other.id),
      docs: await db.documents.where('claimId').equals(other.id).toArray(),
      events: await db.claimEvents.where('claimId').equals(other.id).toArray(),
      files: (await db.files.bulkGet(['o-1', 'card-1'])).map((f) => f && { ...f, blob: undefined, size: f.blob.size }),
      cardBytes: await (await db.files.get('card-1'))?.blob.text(),
    }
    expect(otherBefore.files[1]?.bytes).toBe(80)
    expect(otherBefore.files[0]?.bytes).toBe(120)

    expect(await deleteCompletedClaim(db, paid.id)).toEqual({ ok: true })

    expect(await db.claims.get(other.id)).toEqual(otherBefore.claim)
    expect(await db.documents.where('claimId').equals(other.id).toArray()).toEqual(otherBefore.docs)
    expect(await db.claimEvents.where('claimId').equals(other.id).toArray()).toEqual(otherBefore.events)
    const filesAfter = (await db.files.bulkGet(['o-1', 'card-1'])).map((f) => f && { ...f, blob: undefined, size: f.blob.size })
    expect(filesAfter).toEqual(otherBefore.files)
    expect(await (await db.files.get('card-1'))?.blob.text()).toBe(otherBefore.cardBytes)
    // Only the deleted claim's ops were queued.
    const ops = await db.outbox.toArray()
    expect(ops.every((op) => op.entityId !== other.id && op.entityId !== 'o-1' && op.entityId !== 'card-1')).toBe(true)
  })

  it('claim-tracking.delete-completed.offline: deleting offline queues one claim.delete, one claimEvent.delete per event, one document.delete per document and one file.delete per file', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')

    setOnline(false)
    expect(await deleteCompletedClaim(db, claim.id)).toEqual({ ok: true })

    const types = await outboxTypes(db)
    expect(types).toHaveLength(17)
    expect(types.filter((t) => t === 'claim.delete')).toHaveLength(1)
    expect(types.filter((t) => t === 'claimEvent.delete')).toHaveLength(2)
    expect(types.filter((t) => t === 'document.delete')).toHaveLength(4)
    expect(types.filter((t) => t === 'file.delete')).toHaveLength(10)
  })

  it('claim-tracking.delete-completed.offline: a failing outbox write leaves the claim, its events, documents and files untouched', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')
    const before = await snapshot(db)

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(deleteCompletedClaim(db, claim.id)).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect(await snapshot(db)).toEqual(before)
  })

  it('claim-tracking.delete-completed.resync: a claim deleted offline has its ops flushed and the outbox emptied', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await seedClaim(db, 'paid')

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    const engine = createSyncEngine(db, adapter)
    await engine.flush()
    pushed.length = 0

    setOnline(false)
    expect(await deleteCompletedClaim(db, claim.id)).toEqual({ ok: true })
    expect(await db.outbox.count()).toBe(17)

    setOnline(true)
    await engine.flush()
    expect(await db.outbox.count()).toBe(0)
    expect(pushed.flat()).toHaveLength(17)
  })
})
