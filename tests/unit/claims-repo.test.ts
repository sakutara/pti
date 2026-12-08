import { describe, it, expect, afterEach, afterAll, beforeEach, vi } from 'vitest'
import Dexie from 'dexie'
import { Blob as NodeBlob } from 'node:buffer'
import { AppDB } from '../../src/db/db'
import type { Person } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { StoredFile } from '../../src/domain/types'
import type { Claim } from '../../src/domain/claim-types'
import {
  createDraft,
  getClaim,
  updateClaim,
  listClaims,
  attachDocuments,
  detachDocuments,
  listClaimDocuments,
  pickableDocuments,
  deleteDraft,
  setStatus,
  listClaimEvents,
  recordOriginals,
  reopenClaim,
  undoOutcome,
  addClaimFiles,
  removeClaimDocuments,
} from '../../src/data/claims-repo'
import { updateDocument, confirmAmount, type DocumentDeps, type PickedFile } from '../../src/data/documents-repo'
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

function invoice(id: string, overrides: Partial<DocumentRecord> = {}): DocumentRecord {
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

function fileRecord(id: string, docId: string): StoredFile {
  return {
    id,
    ownerType: 'document',
    ownerId: docId,
    kind: 'document',
    mime: 'image/jpeg',
    blob: new NodeBlob(['x'], { type: 'image/jpeg' }) as unknown as Blob,
    bytes: 1,
    sha256: 'abc',
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
  }
}

async function outboxTypes(db: AppDB): Promise<string[]> {
  return (await db.outbox.orderBy('createdAt').toArray()).map((op) => op.type)
}

async function newDraft(db: AppDB, personId = HOLDER, type: 'outpatient' | 'optical' = 'outpatient'): Promise<Claim> {
  const result = await createDraft(db, { personId, type }, TODAY)
  if (!result.ok) throw new Error(JSON.stringify(result.errors))
  return result.claim
}

describe('claims.wizard.create-draft: draft claims', () => {
  it('claims.wizard.create-draft: stores a draft with the holder personId and type outpatient', async () => {
    const db = freshDb()
    await seedPersons(db)

    const result = await createDraft(db, { personId: HOLDER, type: 'outpatient' }, TODAY)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.claim).toMatchObject({
      personId: HOLDER,
      type: 'outpatient',
      status: 'draft',
      wizardStep: 0,
      totalClaimed: 0,
      treatmentDate: TODAY,
      deleted: 0,
    })
    expect(await db.claims.get(result.claim.id)).toEqual(result.claim)
    expect(await outboxTypes(db)).toEqual(['claim.upsert'])
  })

  it('claims.check.optical-dependent: optical is refused when the person is a dependent', async () => {
    const db = freshDb()
    await seedPersons(db)

    const result = await createDraft(db, { personId: CHILD, type: 'optical' }, TODAY)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.type).toBeDefined()
    expect(await db.claims.count()).toBe(0)
  })

  it('claims.wizard.create-draft: a person that does not exist is refused', async () => {
    const db = freshDb()
    const result = await createDraft(db, { personId: 'nobody', type: 'outpatient' }, TODAY)
    expect(result.ok).toBe(false)
    expect(await db.claims.count()).toBe(0)
  })
})

describe('claims.wizard.offline: saving a step offline', () => {
  it('claims.wizard.offline: updating a claim writes it and queues a claim.upsert op in the same transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.outbox.clear()

    setOnline(false)
    const result = await updateClaim(db, claim.id, {
      wizardStep: 2,
      type: 'outpatient',
      treatmentDate: '2026-11-20',
      reason: 'khám tổng quát',
      facilityId: null,
      facilityName: 'Phòng khám ABC',
    })
    expect(result.ok).toBe(true)

    expect(await db.claims.get(claim.id)).toMatchObject({
      wizardStep: 2,
      treatmentDate: '2026-11-20',
      facilityName: 'Phòng khám ABC',
    })
    const ops = await db.outbox.toArray()
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ type: 'claim.upsert', entity: 'claim', entityId: claim.id })
  })

  it('claims.wizard.offline: a failing outbox write rolls the claim update back', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(updateClaim(db, claim.id, { wizardStep: 3 })).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect((await db.claims.get(claim.id))?.wizardStep).toBe(0)
  })

  it('claims.wizard.resync: four offline claim writes queue four ops that one sync flush drains', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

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
    expect(await db.outbox.count()).toBe(0)
    pushed.length = 0

    setOnline(false)
    for (const step of [1, 2, 3, 4]) {
      const result = await updateClaim(db, claim.id, { wizardStep: step as 1 | 2 | 3 | 4 })
      expect(result.ok).toBe(true)
    }
    expect(await db.outbox.count()).toBe(4)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat()).toHaveLength(4)
    expect(pushed.flat().every((op) => op.type === 'claim.upsert')).toBe(true)
    expect(await db.outbox.count()).toBe(0)
  })
})

function photo(name: string, text: string, type = 'image/jpeg'): PickedFile {
  return Object.assign(new NodeBlob([text], { type }) as unknown as Blob, { name })
}

/** Fake downscale: output bytes equal the input bytes, so equal inputs have equal hashes. */
function echo(failOn?: string): DocumentDeps {
  return {
    downscale: async (file: Blob) => {
      const text = await file.text()
      if (failOn !== undefined && text === failOn) throw new Error('decode failed')
      return { blob: new NodeBlob([text], { type: 'image/jpeg' }) as unknown as Blob, width: 2000, height: 1500 }
    },
  }
}

async function claimDocs(db: AppDB, claimId: string): Promise<DocumentRecord[]> {
  return (await db.documents.where('claimId').equals(claimId).toArray()).filter((d) => d.deleted === 0)
}

describe('document-library: photos and PDFs added to a claim', () => {
  it('document-library.add.capture: one photo becomes one document with the claim claimId and personId, its file in the same transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.outbox.clear()

    const result = await addClaimFiles(db, claim.id, [photo('bill.jpg', 'bill-1')], { category: 'invoice' }, echo())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [doc] = result.added
    expect(doc).toMatchObject({ claimId: claim.id, personId: HOLDER, category: 'invoice', fileIds: [doc.fileIds[0]] })
    expect(doc.fileIds).toHaveLength(1)
    expect(await db.files.get(doc.fileIds[0])).toMatchObject({ ownerType: 'document', ownerId: doc.id, deleted: 0 })
    expect(await outboxTypes(db)).toEqual(['file.upsert', 'document.upsert'])
  })

  it('document-library.add.upload-many: three photos picked at once become three documents of that claim', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await addClaimFiles(
      db,
      claim.id,
      [photo('a.jpg', 'a'), photo('b.jpg', 'b'), photo('c.jpg', 'c')],
      { category: 'other' },
      echo(),
    )
    expect(result.ok).toBe(true)
    expect(await claimDocs(db, claim.id)).toHaveLength(3)
  })

  it('document-library.add.einvoice-pdf: a PDF is stored with its bytes unchanged as one document', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    const pdf = photo('hoadon.pdf', '%PDF-1.4 einvoice', 'application/pdf')

    const result = await addClaimFiles(db, claim.id, [pdf], { category: 'invoice' }, {
      ...echo(),
      readPdf: async () => ({ pages: 1, encrypted: false, textLines: [] }),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added).toHaveLength(1)
    const stored = await db.files.get(result.added[0].fileIds[0])
    expect(stored?.mime).toBe('application/pdf')
    expect(await stored?.blob.text()).toBe('%PDF-1.4 einvoice')
  })

  it('document-library.add.protected-pdf: a password-protected PDF is not stored and the reason is reported', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await addClaimFiles(db, claim.id, [photo('khoa.pdf', 'locked', 'application/pdf')], { category: 'invoice' }, {
      ...echo(),
      readPdf: async () => ({ pages: 0, encrypted: true, textLines: [] }),
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added).toHaveLength(0)
    expect(result.failed).toEqual([{ name: 'khoa.pdf', code: 'pdf.protected' }])
    expect(await db.documents.count()).toBe(0)
  })

  it('document-library.add.unreadable: one of three files that cannot be decoded leaves two documents and names it', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await addClaimFiles(
      db,
      claim.id,
      [photo('a.jpg', 'a'), photo('hong.jpg', 'bad'), photo('c.jpg', 'c')],
      { category: 'other' },
      echo('bad'),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added).toHaveLength(2)
    expect(result.failed).toEqual([{ name: 'hong.jpg', code: 'file.unreadable' }])
    expect(await claimDocs(db, claim.id)).toHaveLength(2)
  })

  it('document-library.add.duplicate: an image already in a live document of this claim is skipped and reported', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await addClaimFiles(db, claim.id, [photo('a.jpg', 'same')], { category: 'other' }, echo())

    const result = await addClaimFiles(db, claim.id, [photo('again.jpg', 'same')], { category: 'other' }, echo())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added).toHaveLength(0)
    expect(result.duplicates).toEqual(['again.jpg'])
    expect(await claimDocs(db, claim.id)).toHaveLength(1)
  })

  it('document-library.add.other-claim: the same image in a live document of another claim is stored again and the other document is unchanged', async () => {
    const db = freshDb()
    await seedPersons(db)
    const first = await newDraft(db)
    const second = await newDraft(db)
    await addClaimFiles(db, first.id, [photo('a.jpg', 'shared')], { category: 'other' }, echo())
    const before = await claimDocs(db, first.id)

    const result = await addClaimFiles(db, second.id, [photo('a.jpg', 'shared')], { category: 'other' }, echo())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added).toHaveLength(1)
    expect(result.duplicates).toEqual([])
    expect(result.added[0].claimId).toBe(second.id)
    expect(await claimDocs(db, first.id)).toEqual(before)
  })

  it('document-library.add.locked: a submitted claim refuses the photo and nothing is stored', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'submitted')

    const result = await addClaimFiles(db, claim.id, [photo('a.jpg', 'a')], { category: 'other' }, echo())
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
    expect(await db.documents.count()).toBe(0)
    expect(await db.files.count()).toBe(0)
  })

  it('document-library.add.locked: a claim submitted while the photo is prepared is refused inside the transaction and nothing is stored', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.claims.put({ ...claim, bundleFileIds: ['built-1'], totalClaimed: 555 })
    const before = await db.claims.get(claim.id)

    const submitMidPrepare: DocumentDeps = {
      downscale: async (file: Blob) => {
        await db.claims.update(claim.id, { status: 'submitted' })
        return { blob: file, width: 2000, height: 1500 }
      },
    }
    const result = await addClaimFiles(db, claim.id, [photo('a.jpg', 'late')], { category: 'other' }, submitMidPrepare)
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
    expect(await db.documents.count()).toBe(0)
    expect(await db.files.count()).toBe(0)
    expect(await db.claims.get(claim.id)).toEqual({ ...before, status: 'submitted' })
  })

  it('document-library.add.offline: a photo added offline is stored and its ops are queued in the same transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.outbox.clear()

    setOnline(false)
    const result = await addClaimFiles(db, claim.id, [photo('a.jpg', 'off')], { category: 'other' }, echo())
    expect(result.ok).toBe(true)
    expect(await claimDocs(db, claim.id)).toHaveLength(1)
    expect(await outboxTypes(db)).toEqual(['file.upsert', 'document.upsert'])
  })

  it('document-library.add.resync: three photos added offline are flushed by one sync and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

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
    for (const name of ['a', 'b', 'c']) {
      const result = await addClaimFiles(db, claim.id, [photo(`${name}.jpg`, name)], { category: 'other' }, echo())
      expect(result.ok).toBe(true)
    }
    expect(await db.outbox.count()).toBe(6)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat()).toHaveLength(6)
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.add.need-info: a photo added to a need_info claim clears its built files and recomputes the total', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')
    await db.claims.put({ ...claim, bundleFileIds: ['built-1'], totalClaimed: 999 })
    await db.documents.put(invoice('old', { claimId: claim.id, amount: 120000 }))

    const result = await addClaimFiles(db, claim.id, [photo('a.jpg', 'extra')], { category: 'other' }, echo())
    expect(result.ok).toBe(true)
    const after = await db.claims.get(claim.id)
    expect(after?.bundleFileIds).toEqual([])
    expect(after?.totalClaimed).toBe(120000)
  })

  it('document-ocr.queue.offline: an invoice photo added offline is stored with ocrStatus pending and no amount', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    setOnline(false)
    const result = await addClaimFiles(db, claim.id, [photo('bill.jpg', 'bill')], { category: 'invoice', read: true }, echo())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added[0]).toMatchObject({ ocrStatus: 'pending', amount: null })
  })

  it('document-ocr.queue.claim-pages: a prescription photo of category other is queued for reading and keeps other until read', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await addClaimFiles(db, claim.id, [photo('don.jpg', 'don')], { category: 'other', read: true }, echo())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.added[0]).toMatchObject({ ocrStatus: 'pending', category: 'other', claimId: claim.id })
  })
})

describe('document-library.edit: documents of a draft claim edited offline', () => {
  it('document-library.edit.offline: a category change to a claim page is stored with its document.upsert op in one transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    const added = await addClaimFiles(db, claim.id, [photo('a.jpg', 'edit-1')], { category: 'other' }, echo())
    if (!added.ok) throw new Error('setup failed')
    await db.outbox.clear()

    setOnline(false)
    const result = await updateDocument(db, added.added[0].id, { category: 'invoice' })
    expect(result.ok).toBe(true)
    expect((await db.documents.get(added.added[0].id))?.category).toBe('invoice')
    expect(await outboxTypes(db)).toEqual(['document.upsert'])
  })

  it('document-library.edit.resync: two edits made offline are flushed by one sync and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    const added = await addClaimFiles(db, claim.id, [photo('a.jpg', 'edit-2'), photo('b.jpg', 'edit-3')], { category: 'other' }, echo())
    if (!added.ok) throw new Error('setup failed')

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
    for (const doc of added.added) {
      expect((await updateDocument(db, doc.id, { category: 'invoice' })).ok).toBe(true)
    }
    expect(await db.outbox.count()).toBe(2)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat()).toHaveLength(2)
    expect(await db.outbox.count()).toBe(0)
  })
})

async function claimInStatus(db: AppDB, status: Claim['status']): Promise<Claim> {
  const claim = await newDraft(db)
  const next: Claim = { ...claim, status, submittedAt: 1_700_000_000_000 }
  await db.claims.put(next)
  return next
}

describe('claim-submission.supplement: editing a claim in need_info', () => {
  it('claim-submission.supplement.fields: in need_info the diagnosis, dates, facility and reason are saved and the status stays need_info', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')

    const result = await updateClaim(db, claim.id, {
      diagnosis: 'J02.9',
      treatmentDate: '2026-11-20',
      admissionDate: '2026-11-18',
      dischargeDate: '2026-11-21',
      facilityId: null,
      facilityName: 'Phòng khám XYZ',
      reason: 'viêm họng',
    })
    expect(result.ok).toBe(true)
    expect(await db.claims.get(claim.id)).toMatchObject({
      status: 'need_info',
      diagnosis: 'J02.9',
      treatmentDate: '2026-11-20',
      admissionDate: '2026-11-18',
      dischargeDate: '2026-11-21',
      facilityName: 'Phòng khám XYZ',
      reason: 'viêm họng',
    })
  })

  it('claim-submission.supplement.fields: in need_info a patch that changes the claim type is refused with error.claimLocked and nothing is saved', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')

    const result = await updateClaim(db, claim.id, { type: 'dental', diagnosis: 'K02' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toEqual({ status: 'error.claimLocked' })
    expect(await db.claims.get(claim.id)).toMatchObject({ type: 'outpatient', diagnosis: null, status: 'need_info' })
  })

  it('claim-submission.supplement.fields: in need_info a patch that repeats the current type is accepted', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')

    const result = await updateClaim(db, claim.id, { type: 'outpatient', reason: 'đau bụng' })
    expect(result.ok).toBe(true)
    expect(await db.claims.get(claim.id)).toMatchObject({ type: 'outpatient', reason: 'đau bụng', status: 'need_info' })
  })

  it('claim-submission.supplement.fields: supplementText is saved in need_info, draft and ready', async () => {
    const db = freshDb()
    await seedPersons(db)
    for (const status of ['need_info', 'draft', 'ready'] as const) {
      const claim = await claimInStatus(db, status)
      const result = await updateClaim(db, claim.id, { supplementText: 'Mã chẩn đoán đúng là J02.9' })
      expect(result.ok).toBe(true)
      expect(await db.claims.get(claim.id)).toMatchObject({ status, supplementText: 'Mã chẩn đoán đúng là J02.9' })
    }
  })

  it('claim-submission.supplement.fields: supplementText is not editable once the claim is submitted', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'submitted')

    const result = await updateClaim(db, claim.id, { supplementText: 'muộn' })
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
  })

  it('claim-submission.supplement.fields: statuses other than draft, ready and need_info refuse field edits with error.claimLocked', async () => {
    const db = freshDb()
    await seedPersons(db)
    for (const status of ['submitted', 'approved', 'partially_approved', 'rejected', 'paid'] as const) {
      const claim = await claimInStatus(db, status)
      const result = await updateClaim(db, claim.id, { reason: 'thử' })
      expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
      expect((await db.claims.get(claim.id))?.reason).toBe('')
    }
  })

  it('claim-submission.supplement.fields: a step move alone is allowed in need_info', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')

    const result = await updateClaim(db, claim.id, { wizardStep: 4 })
    expect(result.ok).toBe(true)
    expect(await db.claims.get(claim.id)).toMatchObject({ wizardStep: 4, status: 'need_info' })
  })

  it('claim-submission.supplement.offline: supplementText written offline in need_info stores the claim and queues one claim.upsert', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')
    await db.outbox.clear()

    setOnline(false)
    const result = await updateClaim(db, claim.id, { supplementText: 'Bổ sung ảnh giấy ra viện' })
    expect(result.ok).toBe(true)
    expect(await db.claims.get(claim.id)).toMatchObject({ supplementText: 'Bổ sung ảnh giấy ra viện', status: 'need_info' })
    expect(await outboxTypes(db)).toEqual(['claim.upsert'])
  })

  it('claim-submission.supplement.resync: supplementText saved offline is flushed and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'need_info')
    await db.outbox.clear()

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    const engine = createSyncEngine(db, adapter)

    setOnline(false)
    await updateClaim(db, claim.id, { supplementText: 'Mã chẩn đoán đúng là J02.9' })
    expect(await db.outbox.count()).toBe(1)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat().map((op) => op.type)).toEqual(['claim.upsert'])
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('claim-tracking.status: recording need_info with an insurer request', () => {
  it('claim-tracking.status.need-info-request: recording need_info stores the request as rejectionReason and as the event note', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await claimInStatus(db, 'submitted')

    const request = 'Bổ sung giấy ra viện có dấu đỏ'
    const result = await setStatus(db, claim.id, 'need_info', { rejectionReason: request }, { note: request })
    expect(result.ok).toBe(true)
    expect(await db.claims.get(claim.id)).toMatchObject({ status: 'need_info', rejectionReason: request })
    const events = await listClaimEvents(db, claim.id)
    expect(events.at(-1)).toMatchObject({ status: 'need_info', note: request })
  })
})

describe('claims.invoices: totals and the invoice list', () => {
  it('claims.invoices.total: totalClaimed is the sum of the confirmed invoices of 300000 and 450000', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.documents.bulkPut([invoice('inv-1', { amount: 300000 }), invoice('inv-2', { amount: 450000 })])

    const result = await attachDocuments(db, claim.id, ['inv-1', 'inv-2'])
    expect(result.ok).toBe(true)
    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(750000)
  })

  it('claims.invoices.total: editing a claimed invoice amount recomputes the total in the same write', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.documents.bulkPut([invoice('inv-1', { amount: 300000 }), invoice('inv-2', { amount: 450000 })])
    await attachDocuments(db, claim.id, ['inv-1', 'inv-2'])
    await db.outbox.clear()

    const edited = await updateDocument(db, 'inv-2', { amount: 500000 })
    expect(edited.ok).toBe(true)

    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(800000)
    expect(await outboxTypes(db)).toEqual(expect.arrayContaining(['document.upsert', 'claim.upsert']))
  })

  it('claims.invoices.unconfirmed: an OCR amount that is not confirmed stays out of the total until confirmed', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.documents.bulkPut([
      invoice('inv-1', { amount: 300000 }),
      invoice('inv-ocr', { amount: 200000, amountSource: 'ocr', amountConfirmed: false }),
    ])

    await attachDocuments(db, claim.id, ['inv-1', 'inv-ocr'])
    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(300000)

    const confirmed = await confirmAmount(db, 'inv-ocr')
    expect(confirmed.ok).toBe(true)
    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(500000)
  })

  it('claims.invoices.remove: removing the 450000 invoice drops the total to 300000 and returns it to the library', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.documents.bulkPut([invoice('inv-1', { amount: 300000 }), invoice('inv-2', { amount: 450000 })])
    await attachDocuments(db, claim.id, ['inv-1', 'inv-2'])

    const result = await detachDocuments(db, claim.id, ['inv-2'])
    expect(result.ok).toBe(true)

    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(300000)
    expect((await db.documents.get('inv-2'))?.claimId).toBeNull()
  })

  it('claims.invoices.pick: a document that belongs to another claim is not offered and cannot be attached', async () => {
    const db = freshDb()
    await seedPersons(db)
    const first = await newDraft(db)
    const second = await newDraft(db)
    await db.documents.bulkPut([
      invoice('free', { amount: 100000 }),
      invoice('taken', { amount: 200000, claimId: first.id }),
    ])

    const offered = (await pickableDocuments(db, second.id)).map((d) => d.id)
    expect(offered).toContain('free')
    expect(offered).not.toContain('taken')

    const result = await attachDocuments(db, second.id, ['taken'])
    expect(result.ok).toBe(false)
    expect((await db.documents.get('taken'))?.claimId).toBe(first.id)
  })
})

describe('claims.docs: checklist documents', () => {
  it('claims.docs.attach: two prescription photos attached make two prescription documents of the claim', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    const rx = (id: string) => invoice(id, { category: 'prescription', amount: null, amountConfirmed: false, amountSource: null })
    await db.documents.bulkPut([rx('rx-1'), rx('rx-2')])

    const result = await attachDocuments(db, claim.id, ['rx-1', 'rx-2'])
    expect(result.ok).toBe(true)

    const attached = await listClaimDocuments(db, claim.id)
    expect(attached.map((d) => d.id).sort()).toEqual(['rx-1', 'rx-2'])
    expect(attached.every((d) => d.category === 'prescription')).toBe(true)
  })

  it('claims.docs.reuse: a prescription already in the library is attached without storing its image again', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.files.put(fileRecord('file-rx', 'rx-old'))
    await db.documents.put(invoice('rx-old', { category: 'prescription', fileIds: ['file-rx'], amount: null, amountConfirmed: false, amountSource: null }))
    const filesBefore = await db.files.count()

    const result = await attachDocuments(db, claim.id, ['rx-old'])
    expect(result.ok).toBe(true)

    const doc = await db.documents.get('rx-old')
    expect(doc).toMatchObject({ claimId: claim.id, fileIds: ['file-rx'] })
    expect(await db.files.count()).toBe(filesBefore)
  })

  it('claims.docs.detach: removing a document returns it to the library with its fields and files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.files.put(fileRecord('file-rx', 'rx-1'))
    await db.documents.put(invoice('rx-1', { category: 'prescription', fileIds: ['file-rx'], amount: null, amountConfirmed: false, amountSource: null, docDate: '2026-11-19' }))
    await attachDocuments(db, claim.id, ['rx-1'])
    const attachedDoc = await db.documents.get('rx-1')

    const result = await detachDocuments(db, claim.id, ['rx-1'])
    expect(result.ok).toBe(true)

    const after = await db.documents.get('rx-1')
    expect(after).toEqual({ ...attachedDoc, claimId: null, updatedAt: after?.updatedAt })
    expect(after?.fileIds).toEqual(['file-rx'])
    expect(await db.files.get('file-rx')).toMatchObject({ deleted: 0 })
  })
})

/** A document with one file, attached to the claim (the file's bytes are the text 'x'). */
async function attachWithFile(db: AppDB, claimId: string, docId: string, fileId: string, overrides: Partial<DocumentRecord> = {}) {
  await db.files.put(fileRecord(fileId, docId))
  await db.documents.put(invoice(docId, { fileIds: [fileId], ...overrides }))
  const attached = await attachDocuments(db, claimId, [docId])
  if (!attached.ok) throw new Error(JSON.stringify(attached.errors))
}

const RX: Partial<DocumentRecord> = { category: 'prescription', amount: null, amountConfirmed: false, amountSource: null }

describe('document-library.remove: removing documents from a claim', () => {
  it('document-library.remove.confirm: removing one of 3 pages leaves 2 pages, purges that page and its file and keeps the other files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'page-1', 'file-1', RX)
    await attachWithFile(db, claim.id, 'page-2', 'file-2', RX)
    await attachWithFile(db, claim.id, 'page-3', 'file-3', RX)
    await db.outbox.clear()

    const result = await removeClaimDocuments(db, claim.id, ['page-2'])
    expect(result.ok).toBe(true)

    expect((await listClaimDocuments(db, claim.id)).map((d) => d.id).sort()).toEqual(['page-1', 'page-3'])
    expect(await db.documents.get('page-2')).toMatchObject({ claimId: claim.id, deleted: 1 })
    expect(await db.files.get('file-2')).toMatchObject({ deleted: 1, bytes: 0 })
    expect(await (await db.files.get('file-2'))?.blob.size).toBe(0)
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.files.get('file-3')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await (await db.files.get('file-1'))?.blob.text()).toBe('x')
    expect((await outboxTypes(db)).sort()).toEqual(['document.delete', 'file.delete'])
  })

  it('document-library.remove.need-info: removing a document of a need_info claim discards its built files in the same transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await removeClaimDocuments(db, claim.id, ['inv-a'])
    expect(result.ok).toBe(true)

    expect(await getClaim(db, claim.id)).toMatchObject({ bundleFileIds: [], totalClaimed: 450000 })
    expect((await db.documents.get('inv-a'))?.deleted).toBe(1)
    expect((await db.documents.get('inv-b'))?.deleted).toBe(0)
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect((await db.files.get('bundle-2'))?.deleted).toBe(1)
    expect((await outboxTypes(db)).sort()).toEqual(['claim.upsert', 'document.delete', 'file.delete', 'file.delete'].sort())
  })

  it('document-library.remove.offline: removing a document offline stores the deletes and their outbox ops in one transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'page-1', 'file-1', RX)
    await db.outbox.clear()

    setOnline(false)
    const result = await removeClaimDocuments(db, claim.id, ['page-1'])
    expect(result.ok).toBe(true)

    expect(await db.documents.get('page-1')).toMatchObject({ deleted: 1 })
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 1, bytes: 0 })
    expect((await db.outbox.toArray()).map((op) => op.type).sort()).toEqual(['document.delete', 'file.delete'])
  })

  it('document-library.remove.offline: a failing outbox write rolls the removal back and keeps the document and its bytes', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'page-1', 'file-1', RX)
    await db.outbox.clear()

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(removeClaimDocuments(db, claim.id, ['page-1'])).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect(await db.documents.get('page-1')).toMatchObject({ deleted: 0, claimId: claim.id })
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.remove.resync: two documents removed offline are flushed and the outbox is empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'page-1', 'file-1', RX)
    await attachWithFile(db, claim.id, 'page-2', 'file-2', RX)
    await db.outbox.clear()

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    setOnline(false)
    const result = await removeClaimDocuments(db, claim.id, ['page-1', 'page-2'])
    expect(result.ok).toBe(true)
    expect(await db.outbox.count()).toBe(4)

    setOnline(true)
    await createSyncEngine(db, adapter).flush()
    expect(pushed.flat().map((op) => op.type).sort()).toEqual(['document.delete', 'document.delete', 'file.delete', 'file.delete'])
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.remove.locked: removing a document of a submitted claim writes nothing and returns error.claimLocked', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await db.files.put(fileRecord('file-a', 'inv-a'))
    await db.documents.update('inv-a', { fileIds: ['file-a'] })
    await db.outbox.clear()

    const result = await removeClaimDocuments(db, claim.id, ['inv-a'])
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })

    expect(await db.documents.get('inv-a')).toMatchObject({ deleted: 0, claimId: claim.id })
    expect(await db.files.get('file-a')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.remove.not-in-claim: a document of another claim is refused and nothing is written, its files included', async () => {
    const db = freshDb()
    await seedPersons(db)
    const mine = await newDraft(db)
    const other = await newDraft(db)
    await attachWithFile(db, mine.id, 'own', 'file-own', RX)
    await attachWithFile(db, other.id, 'theirs', 'file-theirs', RX)
    await db.outbox.clear()

    const result = await removeClaimDocuments(db, mine.id, ['own', 'theirs'])
    expect(result).toEqual({ ok: false, errors: { documentId: 'error.documentNotInClaim' } })

    expect(await db.documents.get('own')).toMatchObject({ deleted: 0, claimId: mine.id })
    expect(await db.documents.get('theirs')).toMatchObject({ deleted: 0, claimId: other.id })
    expect(await db.files.get('file-theirs')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.files.get('file-own')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.remove.not-in-claim: an unknown document id is refused and nothing is written', async () => {
    const db = freshDb()
    await seedPersons(db)
    const mine = await newDraft(db)
    await attachWithFile(db, mine.id, 'own', 'file-own', RX)
    await db.outbox.clear()

    const result = await removeClaimDocuments(db, mine.id, ['own', 'missing'])
    expect(result).toEqual({ ok: false, errors: { documentId: 'error.documentNotInClaim' } })
    expect(await db.documents.get('own')).toMatchObject({ deleted: 0 })
    expect(await db.files.get('file-own')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('claims.invoices.remove: removing the 450000 invoice drops the total to 300000 and purges its files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'inv-1', 'file-1', { amount: 300000 })
    await attachWithFile(db, claim.id, 'inv-2', 'file-2', { amount: 450000 })

    const result = await removeClaimDocuments(db, claim.id, ['inv-2'])
    expect(result.ok).toBe(true)

    expect((await getClaim(db, claim.id))?.totalClaimed).toBe(300000)
    expect(await db.documents.get('inv-2')).toMatchObject({ deleted: 1, claimId: claim.id })
    expect(await db.files.get('file-2')).toMatchObject({ deleted: 1, bytes: 0 })
    expect(await db.documents.get('inv-1')).toMatchObject({ deleted: 0, claimId: claim.id })
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 0, bytes: 1 })
  })

  it('claims.docs.detach: removing a checklist document soft-deletes it with its file and leaves no document with claimId null', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'rx-1', 'file-rx', RX)
    const nullBefore = (await db.documents.filter((d) => d.claimId === null).toArray()).length

    const result = await removeClaimDocuments(db, claim.id, ['rx-1'])
    expect(result.ok).toBe(true)

    expect(await db.documents.get('rx-1')).toMatchObject({ deleted: 1, claimId: claim.id })
    expect(await db.files.get('file-rx')).toMatchObject({ deleted: 1, bytes: 0 })
    expect(await listClaimDocuments(db, claim.id)).toEqual([])
    expect((await db.documents.filter((d) => d.claimId === null).toArray()).length).toBe(nullBefore)
  })
})

describe('claims.list: listing, status and deleting drafts', () => {
  it('claims.list.delete-draft: deleting a draft soft-deletes it and its documents and files, queueing an op per change', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'inv-1', 'file-1', { amount: 300000 })
    await db.outbox.clear()

    const result = await deleteDraft(db, claim.id)
    expect(result.ok).toBe(true)

    expect((await db.claims.get(claim.id))?.deleted).toBe(1)
    expect(await getClaim(db, claim.id)).toBeUndefined()
    expect(await db.documents.get('inv-1')).toMatchObject({ deleted: 1, claimId: claim.id })
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 1, bytes: 0 })
    expect((await outboxTypes(db)).sort()).toEqual(['claim.delete', 'document.delete', 'file.delete'])
  })

  it('claims.list.delete-draft: deleting one draft leaves another draft, its documents and their files untouched', async () => {
    const db = freshDb()
    await seedPersons(db)
    const doomed = await newDraft(db)
    const kept = await newDraft(db)
    await attachWithFile(db, doomed.id, 'inv-1', 'file-1', { amount: 300000 })
    await attachWithFile(db, kept.id, 'inv-2', 'file-2', { amount: 450000 })
    await db.outbox.clear()

    expect((await deleteDraft(db, doomed.id)).ok).toBe(true)

    expect(await getClaim(db, kept.id)).toMatchObject({ status: 'draft', deleted: 0, totalClaimed: 450000 })
    expect(await db.documents.get('inv-2')).toMatchObject({ deleted: 0, claimId: kept.id })
    expect(await db.files.get('file-2')).toMatchObject({ deleted: 0, bytes: 1 })
    const touched = (await db.outbox.toArray()).map((op) => op.entityId)
    expect(touched).toEqual(expect.not.arrayContaining([kept.id, 'inv-2', 'file-2']))
  })

  it('claims.list.delete-draft-resync: a draft with 2 documents deleted offline is flushed and the outbox is empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await attachWithFile(db, claim.id, 'inv-1', 'file-1', { amount: 300000 })
    await attachWithFile(db, claim.id, 'inv-2', 'file-2', { amount: 450000 })
    await db.outbox.clear()

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    setOnline(false)
    expect((await deleteDraft(db, claim.id)).ok).toBe(true)

    setOnline(true)
    await createSyncEngine(db, adapter).flush()
    expect(pushed.flat().map((op) => op.type).sort()).toEqual(
      ['claim.delete', 'document.delete', 'document.delete', 'file.delete', 'file.delete'],
    )
    expect(await db.outbox.count()).toBe(0)
  })

  it('claims.list.no-delete-submitted: a submitted claim cannot be deleted', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await setStatus(db, claim.id, 'ready')
    await setStatus(db, claim.id, 'submitted', { submittedAt: 1, sentVia: 'mailto' })

    const result = await deleteDraft(db, claim.id)
    expect(result.ok).toBe(false)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', deleted: 0 })
  })

  it.each(['need_info', 'approved'] as const)(
    'claims.list.delete-draft: deleting an unsent %s claim is refused with error.notDraft and changes nothing',
    async (status) => {
      const db = freshDb()
      await seedPersons(db)
      const claim = await newDraft(db)
      await attachWithFile(db, claim.id, 'inv-1', 'file-1', { amount: 300000 })
      await db.claims.put({ ...((await getClaim(db, claim.id)) as Claim), status, submittedAt: null })
      await db.outbox.clear()

      const claimBefore = await db.claims.get(claim.id)
      const documentsBefore = await db.documents.toArray()
      const filesBefore = await db.files.toArray()

      const result = await deleteDraft(db, claim.id)
      expect(result).toEqual({ ok: false, errors: { status: 'error.notDraft' } })

      expect(await db.claims.get(claim.id)).toEqual(claimBefore)
      expect(await db.documents.toArray()).toEqual(documentsBefore)
      expect(await db.files.toArray()).toEqual(filesBefore)
      expect(await db.outbox.count()).toBe(0)
    },
  )

  it('claims.list.delete-draft: deleting a draft purges its built bundle files and keeps other claims and person files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    const kept = await newDraft(db)
    await attachWithFile(db, claim.id, 'inv-1', 'file-1', { amount: 300000 })
    await db.files.put(bundleFile('built-1', claim.id))
    await db.files.put(bundleFile('built-other', kept.id))
    await db.files.put({ ...bundleFile('card-1', HOLDER), ownerType: 'person', ownerId: HOLDER, kind: 'card-front' })
    await db.claims.put({ ...((await getClaim(db, claim.id)) as Claim), bundleFileIds: ['built-1'] })
    await db.claims.put({ ...((await getClaim(db, kept.id)) as Claim), bundleFileIds: ['built-other'] })
    await db.outbox.clear()

    expect((await deleteDraft(db, claim.id)).ok).toBe(true)

    expect(await db.files.get('built-1')).toMatchObject({ deleted: 1, bytes: 0 })
    expect((await db.files.get('built-1'))?.blob.size).toBe(0)
    expect(await db.files.get('file-1')).toMatchObject({ deleted: 1, bytes: 0 })
    expect(await db.files.get('built-other')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await db.files.get('card-1')).toMatchObject({ deleted: 0, bytes: 1 })
    expect(await getClaim(db, kept.id)).toMatchObject({ bundleFileIds: ['built-other'], deleted: 0 })
    const fileOps = (await db.outbox.toArray()).filter((op) => op.type === 'file.delete').map((op) => op.entityId)
    expect(fileOps.sort()).toEqual(['built-1', 'file-1'])
  })

  it('claims.list.filter: the in-progress group lists submitted, need_info and approved claims, not paid ones, newest treatment date first', async () => {
    const db = freshDb()
    await seedPersons(db)
    const draft = await newDraft(db)
    const submitted = await newDraft(db)
    const needInfo = await newDraft(db, CHILD, 'outpatient')
    const approved = await newDraft(db)
    const paid = await newDraft(db)
    await updateClaim(db, submitted.id, { treatmentDate: '2026-11-01' })
    await updateClaim(db, needInfo.id, { treatmentDate: '2026-11-10' })
    await updateClaim(db, approved.id, { treatmentDate: '2026-11-07' })
    await updateClaim(db, paid.id, { treatmentDate: '2026-11-05' })
    await db.documents.put(invoice('inv-appr', { amount: 300000 }))
    await db.documents.put(invoice('inv-paid', { amount: 300000 }))
    await attachDocuments(db, approved.id, ['inv-appr'])
    await attachDocuments(db, paid.id, ['inv-paid'])
    const sending = [submitted.id, needInfo.id, approved.id, paid.id]
    for (const id of sending) await setStatus(db, id, 'ready')
    for (const id of sending) await setStatus(db, id, 'submitted', { submittedAt: 1, sentVia: 'mailto' })
    await setStatus(db, needInfo.id, 'need_info')
    await setStatus(db, approved.id, 'approved', { approvedAmount: 300000 })
    await setStatus(db, paid.id, 'approved', { approvedAmount: 300000 })
    await setStatus(db, paid.id, 'paid')

    const inProgress = await listClaims(db, { group: 'inProgress' })
    expect(inProgress.map((c) => c.id)).toEqual([needInfo.id, approved.id, submitted.id])
    expect(inProgress.map((c) => c.status)).toEqual(['need_info', 'approved', 'submitted'])

    const drafting = await listClaims(db, { group: 'drafting' })
    expect(drafting.map((c) => c.id)).toEqual([draft.id])

    const onlyChild = await listClaims(db, { personId: CHILD })
    expect(onlyChild.map((c) => c.id)).toEqual([needInfo.id])
  })

  it('claims.list.default-active: the active group lists draft, submitted, approved and partially_approved claims only', async () => {
    const db = freshDb()
    await seedPersons(db)
    const draft = await newDraft(db)
    const submitted = await sentWithAmount(db, 'sub', 100000)
    const approved = await sentWithAmount(db, 'appr', 100000)
    await setStatus(db, approved.id, 'approved', { approvedAmount: 100000 })
    const partial = await sentWithAmount(db, 'part', 100000)
    await setStatus(db, partial.id, 'partially_approved', { approvedAmount: 50000, rejectionReason: 'Thuốc bổ' })
    const rejected = await sentWithAmount(db, 'rej', 100000)
    await setStatus(db, rejected.id, 'rejected', { rejectionReason: 'Ngoài phạm vi' })
    const paid = await sentWithAmount(db, 'paid', 100000)
    await setStatus(db, paid.id, 'approved', { approvedAmount: 100000 })
    await setStatus(db, paid.id, 'paid')

    const active = await listClaims(db, { group: 'active' })
    expect(active).toHaveLength(4)
    expect(new Set(active.map((c) => c.id))).toEqual(new Set([draft.id, submitted.id, approved.id, partial.id]))
    expect(active.map((c) => c.id)).not.toContain(rejected.id)
    expect(active.map((c) => c.id)).not.toContain(paid.id)
  })

  it('claims.list.done: the done group lists only the paid claim', async () => {
    const db = freshDb()
    await seedPersons(db)
    const approved = await sentWithAmount(db, 'appr', 100000)
    await setStatus(db, approved.id, 'approved', { approvedAmount: 100000 })
    const rejected = await sentWithAmount(db, 'rej', 100000)
    await setStatus(db, rejected.id, 'rejected', { rejectionReason: 'Ngoài phạm vi' })
    const paid = await sentWithAmount(db, 'paid', 100000)
    await setStatus(db, paid.id, 'approved', { approvedAmount: 100000 })
    await setStatus(db, paid.id, 'paid')

    const done = await listClaims(db, { group: 'done' })
    expect(done.map((c) => c.id)).toEqual([paid.id])
    expect(done[0].status).toBe('paid')
  })

  it('claims.list.rejected: the rejected group lists only the rejected claim', async () => {
    const db = freshDb()
    await seedPersons(db)
    const draft = await newDraft(db)
    const rejected = await sentWithAmount(db, 'rej', 100000)
    await setStatus(db, rejected.id, 'rejected', { rejectionReason: 'Ngoài phạm vi' })
    const paid = await sentWithAmount(db, 'paid', 100000)
    await setStatus(db, paid.id, 'approved', { approvedAmount: 100000 })
    await setStatus(db, paid.id, 'paid')

    const list = await listClaims(db, { group: 'rejected' })
    expect(list.map((c) => c.id)).toEqual([rejected.id])
    expect(list.map((c) => c.id)).not.toContain(draft.id)
  })

  it('claim-submission.ready.complete: setStatus to ready stores the claim and a claimEvents entry with status ready', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await setStatus(db, claim.id, 'ready', {}, { note: 'Đã dựng hai tệp', amount: null, at: 1000 })
    expect(result.ok).toBe(true)

    expect((await getClaim(db, claim.id))?.status).toBe('ready')
    const events = await listClaimEvents(db, claim.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ claimId: claim.id, status: 'ready', at: 1000, note: 'Đã dựng hai tệp', amount: null })
  })

  it('claim-tracking.status.offline: a status change stores the claim and the event and queues both ops in one transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await setStatus(db, claim.id, 'ready')
    await db.outbox.clear()
    const eventsBefore = (await listClaimEvents(db, claim.id)).length

    setOnline(false)
    const result = await setStatus(db, claim.id, 'submitted', { submittedAt: 5, sentVia: 'mailto' })
    expect(result.ok).toBe(true)

    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', submittedAt: 5, sentVia: 'mailto' })
    expect(await listClaimEvents(db, claim.id)).toHaveLength(eventsBefore + 1)
    expect(await outboxTypes(db)).toEqual(expect.arrayContaining(['claim.upsert', 'claimEvent.upsert']))
  })
})

/** A submitted claim whose live invoices total 750000 (300000 + 450000). */
async function submittedClaimWithTotal(db: AppDB): Promise<Claim> {
  const claim = await newDraft(db)
  await db.documents.put(invoice('inv-a', { amount: 300000 }))
  await db.documents.put(invoice('inv-b', { amount: 450000 }))
  await attachDocuments(db, claim.id, ['inv-a', 'inv-b'])
  await setStatus(db, claim.id, 'ready')
  await setStatus(db, claim.id, 'submitted', { submittedAt: 1, sentVia: 'mailto' })
  return (await getClaim(db, claim.id)) as Claim
}

/** A submitted claim whose single live invoice is `amount` (key names the document). */
async function sentWithAmount(db: AppDB, key: string, amount: number): Promise<Claim> {
  const claim = await newDraft(db)
  await db.documents.put(invoice(`inv-${key}`, { amount }))
  await attachDocuments(db, claim.id, [`inv-${key}`])
  await setStatus(db, claim.id, 'ready')
  await setStatus(db, claim.id, 'submitted', { submittedAt: 1, sentVia: 'mailto' })
  return (await getClaim(db, claim.id)) as Claim
}

describe('claim-tracking.status: approved default, invalid moves, resync and archive lock', () => {
  it('claim-tracking.status.approved-repo-default: approved without an amount takes the claim total for the claim and the event', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)

    const result = await setStatus(db, claim.id, 'approved')
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'approved', approvedAmount: 750000 })
    const events = await listClaimEvents(db, claim.id)
    expect(events[events.length - 1]).toMatchObject({ status: 'approved', amount: 750000 })
  })

  it('claim-tracking.status.invalid-transition: a paid claim refuses any new outcome and writes nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'approved', { approvedAmount: 750000 })
    await setStatus(db, claim.id, 'paid')
    const eventsBefore = await listClaimEvents(db, claim.id)
    await db.outbox.clear()

    const result = await setStatus(db, claim.id, 'approved', { approvedAmount: 750000 })
    expect(result).toEqual({ ok: false, errors: { status: 'error.statusTransitionInvalid' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'paid' })
    expect(await listClaimEvents(db, claim.id)).toHaveLength(eventsBefore.length)
    expect(await db.outbox.count()).toBe(0)
  })

  it('claim-tracking.status.resync: two outcomes recorded offline are flushed by one sync and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)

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
    expect(await db.outbox.count()).toBe(0)
    pushed.length = 0

    setOnline(false)
    expect((await setStatus(db, claim.id, 'approved', { approvedAmount: 750000 })).ok).toBe(true)
    expect((await setStatus(db, claim.id, 'paid')).ok).toBe(true)
    expect(await db.outbox.count()).toBe(4)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat()).toHaveLength(4)
    expect(await db.outbox.count()).toBe(0)
  })

  it('claim-tracking.archive.read-only: an archived rejected claim refuses reopen, undo and status change and changes nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Từ chối' })
    const archived = { ...((await getClaim(db, claim.id)) as Claim), archivedAt: 5, archivedDocuments: [] }
    await db.claims.put(archived)
    const eventsBefore = await listClaimEvents(db, claim.id)
    await db.outbox.clear()

    const locked = { ok: false, errors: { status: 'error.claimArchived' } }
    expect(await reopenClaim(db, claim.id)).toEqual(locked)
    expect(await undoOutcome(db, claim.id)).toEqual(locked)
    expect(await setStatus(db, claim.id, 'draft')).toEqual(locked)

    expect(await getClaim(db, claim.id)).toEqual(archived)
    expect(await listClaimEvents(db, claim.id)).toHaveLength(eventsBefore.length)
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('claim-tracking.status: setStatus applies the transition table and the outcome rules', () => {
  it('claim-tracking.status.invalid-transition: a refused transition writes no claim, event or op', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)
    await db.outbox.clear()

    const result = await setStatus(db, claim.id, 'submitted', { submittedAt: 1, sentVia: 'mailto' })
    expect(result).toEqual({ ok: false, errors: { status: 'error.statusTransitionInvalid' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'draft', submittedAt: null })
    expect(await listClaimEvents(db, claim.id)).toEqual([])
    expect(await outboxTypes(db)).toEqual([])
  })

  it('claim-tracking.status.invalid-transition: a paid claim accepts no status change', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'approved', { approvedAmount: 750000 })
    await setStatus(db, claim.id, 'paid')

    const result = await setStatus(db, claim.id, 'submitted', { submittedAt: 2, sentVia: 'mailto' })
    expect(result.ok).toBe(false)
    expect((await getClaim(db, claim.id))?.status).toBe('paid')
  })

  it('claim-tracking.status.amount-too-high: approved above the claimed total is refused and nothing is saved', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    const eventsBefore = (await listClaimEvents(db, claim.id)).length

    const result = await setStatus(db, claim.id, 'approved', { approvedAmount: 800000 })
    expect(result).toEqual({ ok: false, errors: { approvedAmount: 'error.amountTooHigh' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', approvedAmount: null })
    expect(await listClaimEvents(db, claim.id)).toHaveLength(eventsBefore)
  })

  it('claim-tracking.status.partial: partially approved stores the amount, the reason and an event', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)

    const result = await setStatus(
      db,
      claim.id,
      'partially_approved',
      { approvedAmount: 500000, rejectionReason: 'Thuốc bổ không được chi trả' },
      { note: 'Email phản hồi', amount: 500000 },
    )
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({
      status: 'partially_approved',
      approvedAmount: 500000,
      rejectionReason: 'Thuốc bổ không được chi trả',
    })
    const outcome = (await listClaimEvents(db, claim.id)).filter((e) => e.status === 'partially_approved')
    expect(outcome).toHaveLength(1)
    expect(outcome[0]).toMatchObject({ amount: 500000, note: 'Email phản hồi' })
  })

  it('claim-tracking.status.partial: partially approved without a reason is refused on rejectionReason', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)

    const result = await setStatus(db, claim.id, 'partially_approved', { approvedAmount: 500000 })
    expect(result).toEqual({ ok: false, errors: { rejectionReason: 'error.reasonRequired' } })
    expect((await getClaim(db, claim.id))?.status).toBe('submitted')
  })

  it('claim-submission.supplement.subject: need_info may go back to submitted through setStatus', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'need_info')

    const result = await setStatus(db, claim.id, 'submitted', { submittedAt: 3, sentVia: 'gmail', gmailThreadId: 't9' })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', gmailThreadId: 't9' })
  })
})

describe('claims.wizard.locked: a sent claim refuses edits, need_info takes only documents', () => {
  it('claims.wizard.locked: updateClaim refuses a submitted claim, leaves it unchanged and queues no op', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    const before = await outboxTypes(db)

    const result = await updateClaim(db, claim.id, { diagnosis: 'Viêm họng' })
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ diagnosis: null, status: 'submitted' })
    expect(await outboxTypes(db)).toEqual(before)
  })

  it('claims.wizard.locked: updateClaim refuses an approved claim', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'approved', { approvedAmount: 300000 })

    const result = await updateClaim(db, claim.id, { facilityName: 'Bệnh viện mới' })
    expect(result.ok).toBe(false)
    expect(await getClaim(db, claim.id)).toMatchObject({ facilityName: '', status: 'approved' })
  })

  it('claims.wizard.locked: need_info accepts a field change except the type, and a step move', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'need_info')

    const refused = await updateClaim(db, claim.id, { type: 'dental' })
    expect(refused).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })

    const edited = await updateClaim(db, claim.id, { diagnosis: 'Viêm họng' })
    expect(edited.ok).toBe(true)

    const moved = await updateClaim(db, claim.id, { wizardStep: 4 })
    expect(moved.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'need_info', wizardStep: 4, diagnosis: 'Viêm họng', type: 'outpatient' })
  })

  it('claims.docs.locked: attachDocuments refuses a submitted claim and attaches nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await db.documents.put(invoice('inv-late', { amount: 100000 }))
    const before = await outboxTypes(db)

    const result = await attachDocuments(db, claim.id, ['inv-late'])
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
    expect((await db.documents.get('inv-late'))?.claimId).toBeNull()
    expect(await outboxTypes(db)).toEqual(before)
  })

  it('claims.docs.locked: detachDocuments refuses a submitted claim and keeps the document attached', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)

    const result = await detachDocuments(db, claim.id, ['inv-a'])
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimLocked' } })
    expect((await db.documents.get('inv-a'))?.claimId).toBe(claim.id)
  })

  it('claims.docs.locked: need_info accepts an added photo for the supplement', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'need_info')
    await db.documents.put(invoice('photo-new', { category: 'prescription', amount: null, amountConfirmed: false }))

    const result = await attachDocuments(db, claim.id, ['photo-new'])
    expect(result.ok).toBe(true)
    expect((await db.documents.get('photo-new'))?.claimId).toBe(claim.id)
  })
})

describe('claim-submission.originals: recording the handed-in originals', () => {
  it('claim-submission.originals.confirm: recordOriginals stores the date, queues a claim and an event op in one transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    const before = await outboxTypes(db)

    const result = await recordOriginals(db, claim.id, 1_800_000_000_000, 'Đã nộp bản gốc')
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ originalsSubmittedAt: 1_800_000_000_000, status: 'submitted' })
    expect((await outboxTypes(db)).slice(before.length)).toEqual(['claim.upsert', 'claimEvent.upsert'])
    const events = await listClaimEvents(db, claim.id)
    expect(events.at(-1)).toMatchObject({ status: 'submitted', note: 'Đã nộp bản gốc' })
  })

  it('claim-submission.originals.confirm: a draft claim cannot record originals', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await newDraft(db)

    const result = await recordOriginals(db, claim.id, 1, 'x')
    expect(result).toEqual({ ok: false, errors: { status: 'error.notSent' } })
  })
})

function bundleFile(id: string, claimId: string): StoredFile {
  return {
    id,
    ownerType: 'claim',
    ownerId: claimId,
    kind: 'bundle',
    mime: 'application/pdf',
    blob: new NodeBlob(['x'], { type: 'application/pdf' }) as unknown as Blob,
    bytes: 1,
    sha256: 'abc',
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
  }
}

/** A claim rejected after it was sent, with two built bundle files and the last submitted files recorded. */
async function rejectedClaimWithBundle(db: AppDB): Promise<Claim> {
  const claim = await newDraft(db)
  await setStatus(db, claim.id, 'ready')
  await setStatus(db, claim.id, 'submitted', { submittedAt: 1_700_000_000_000, sentVia: 'mailto', lastSubmittedFileIds: ['bundle-1', 'bundle-2'] })
  await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Thiếu chỉ định xét nghiệm' })
  await db.files.put(bundleFile('bundle-1', claim.id))
  await db.files.put(bundleFile('bundle-2', claim.id))
  await db.claims.put({ ...((await getClaim(db, claim.id)) as Claim), bundleFileIds: ['bundle-1', 'bundle-2'] })
  await db.outbox.clear()
  return (await getClaim(db, claim.id)) as Claim
}

describe('claim-tracking.reapply: reopening a rejected claim for a new submission', () => {
  it('claim-tracking.reapply.reopen: reopenClaim moves a rejected claim to draft at step 2, keeps the reason and send fields, and adds a draft event', async () => {
    const db = freshDb()
    await seedPersons(db)
    const before = await rejectedClaimWithBundle(db)

    const result = await reopenClaim(db, before.id)
    expect(result.ok).toBe(true)

    expect(await getClaim(db, before.id)).toMatchObject({
      status: 'draft',
      wizardStep: 2,
      bundleFileIds: [],
      rejectionReason: 'Thiếu chỉ định xét nghiệm',
      submittedAt: before.submittedAt,
      lastSubmittedFileIds: ['bundle-1', 'bundle-2'],
      originalsSubmittedAt: null,
    })
    const events = await listClaimEvents(db, before.id)
    expect(events.at(-1)).toMatchObject({ status: 'draft', note: 'Mở lại để nộp lại' })
  })

  it('claim-tracking.reapply.files-and-originals: reopening soft-deletes the previous bundle files and keeps originalsSubmittedAt', async () => {
    const db = freshDb()
    await seedPersons(db)
    const rejected = await rejectedClaimWithBundle(db)
    await recordOriginals(db, rejected.id, 1_700_000_500_000, 'Đã nộp bản gốc')
    await db.outbox.clear()

    const result = await reopenClaim(db, rejected.id)
    expect(result.ok).toBe(true)

    expect(await getClaim(db, rejected.id)).toMatchObject({ bundleFileIds: [], originalsSubmittedAt: 1_700_000_500_000 })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect((await db.files.get('bundle-2'))?.deleted).toBe(1)
    expect((await outboxTypes(db)).filter((type) => type === 'file.delete')).toHaveLength(2)
  })

  it('claim-tracking.reapply.only-rejected: reopenClaim refuses a partially_approved claim and leaves it unchanged', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'partially_approved', { approvedAmount: 100000, rejectionReason: 'Chỉ duyệt một phần' })

    const result = await reopenClaim(db, claim.id)
    expect(result).toEqual({ ok: false, errors: { status: 'error.statusTransitionInvalid' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'partially_approved' })
  })

  it('claim-tracking.reapply.no-delete: a reopened draft that was sent cannot be deleted', async () => {
    const db = freshDb()
    await seedPersons(db)
    const rejected = await rejectedClaimWithBundle(db)
    await reopenClaim(db, rejected.id)

    const result = await deleteDraft(db, rejected.id)
    expect(result).toEqual({ ok: false, errors: { status: 'error.claimSent' } })
    expect(await getClaim(db, rejected.id)).toMatchObject({ status: 'draft', deleted: 0 })
  })

  it('claim-tracking.reapply.offline: reopening offline stores the claim, the draft event and the file.delete ops in one transaction', async () => {
    const db = freshDb()
    await seedPersons(db)
    const rejected = await rejectedClaimWithBundle(db)

    setOnline(false)
    const result = await reopenClaim(db, rejected.id)
    expect(result.ok).toBe(true)

    expect(await getClaim(db, rejected.id)).toMatchObject({ status: 'draft', bundleFileIds: [] })
    expect((await outboxTypes(db)).sort()).toEqual(['claim.upsert', 'claimEvent.upsert', 'file.delete', 'file.delete'].sort())
  })

  it('claim-tracking.reapply.offline: a failing outbox write rolls the reopen back', async () => {
    const db = freshDb()
    await seedPersons(db)
    const rejected = await rejectedClaimWithBundle(db)

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(reopenClaim(db, rejected.id)).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect(await getClaim(db, rejected.id)).toMatchObject({ status: 'rejected', bundleFileIds: ['bundle-1', 'bundle-2'] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(0)
  })

  it('claim-tracking.reapply.resync: a reopen made offline is flushed by one sync and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const rejected = await rejectedClaimWithBundle(db)

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    const engine = createSyncEngine(db, adapter)

    setOnline(false)
    expect((await reopenClaim(db, rejected.id)).ok).toBe(true)
    expect(await db.outbox.count()).toBe(4)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat().map((op) => op.type).sort()).toEqual(['claim.upsert', 'claimEvent.upsert', 'file.delete', 'file.delete'].sort())
    expect(await db.outbox.count()).toBe(0)
  })
})

/** A submitted claim (two invoices, total 750000) whose two supplementary files were built before. */
async function submittedWithBuiltBundle(db: AppDB): Promise<Claim> {
  const claim = await submittedClaimWithTotal(db)
  await db.files.put(bundleFile('bundle-1', claim.id))
  await db.files.put(bundleFile('bundle-2', claim.id))
  await db.claims.put({ ...claim, bundleFileIds: ['bundle-1', 'bundle-2'] })
  await db.outbox.clear()
  return (await getClaim(db, claim.id)) as Claim
}

/** A need_info claim (recorded after the submission) with its supplementary files built again. */
async function needInfoWithBuiltBundle(db: AppDB): Promise<Claim> {
  const claim = await submittedClaimWithTotal(db)
  await setStatus(db, claim.id, 'need_info', { rejectionReason: 'Bổ sung giấy ra viện' }, { note: 'Bổ sung giấy ra viện' })
  await db.files.put(bundleFile('bundle-1', claim.id))
  await db.files.put(bundleFile('bundle-2', claim.id))
  await db.claims.put({ ...((await getClaim(db, claim.id)) as Claim), bundleFileIds: ['bundle-1', 'bundle-2'] })
  await db.outbox.clear()
  return (await getClaim(db, claim.id)) as Claim
}

/** The claim.upsert ops of the outbox, oldest first. */
async function claimUpsertOps(db: AppDB) {
  return (await db.outbox.orderBy('createdAt').toArray()).filter((op) => op.type === 'claim.upsert')
}

describe('claim-submission.supplement: built files are never stale', () => {
  it('claim-submission.supplement.rebuild-first: recording need_info clears the built files, soft-deletes them and queues one file.delete each', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedWithBuiltBundle(db)

    const result = await setStatus(db, claim.id, 'need_info', { rejectionReason: 'Bổ sung giấy ra viện' })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'need_info', bundleFileIds: [] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect((await db.files.get('bundle-2'))?.deleted).toBe(1)
    expect((await outboxTypes(db)).filter((type) => type === 'file.delete')).toHaveLength(2)
  })

  it('claim-submission.supplement.stale-after-edit: changing the diagnosis of a need_info claim clears its built files in one claim.upsert', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await updateClaim(db, claim.id, { diagnosis: 'J02.9' })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ diagnosis: 'J02.9', bundleFileIds: [] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect(await claimUpsertOps(db)).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ bundleFileIds: [], diagnosis: 'J02.9' }) }),
    ])
  })

  it('claim-submission.supplement.stale-after-edit: repeating the stored values of a need_info claim keeps its built files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await updateClaim(db, claim.id, { diagnosis: claim.diagnosis, reason: claim.reason })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ bundleFileIds: ['bundle-1', 'bundle-2'] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(0)
  })

  it('claim-submission.supplement.stale-after-edit: attaching a photo to a need_info claim clears its built files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)
    await db.documents.put(invoice('photo-new', { category: 'prescription', amount: null, amountConfirmed: false }))

    const result = await attachDocuments(db, claim.id, ['photo-new'])
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ bundleFileIds: [] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect(await claimUpsertOps(db)).toHaveLength(1)
    expect(await claimUpsertOps(db)).toEqual([expect.objectContaining({ payload: expect.objectContaining({ bundleFileIds: [] }) })])
  })

  it('claim-submission.supplement.stale-after-edit: detaching a document from a need_info claim clears its built files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await detachDocuments(db, claim.id, ['inv-a'])
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ bundleFileIds: [] })
    expect((await db.files.get('bundle-2'))?.deleted).toBe(1)
  })

  it('claim-submission.supplement.text-keeps-files: editing only the supplement text keeps the built files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await updateClaim(db, claim.id, { supplementText: 'Mã chẩn đoán đúng là J02.9' })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({
      supplementText: 'Mã chẩn đoán đúng là J02.9',
      bundleFileIds: ['bundle-1', 'bundle-2'],
    })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(0)
    expect(await outboxTypes(db)).toEqual(['claim.upsert'])
  })

  it('claim-submission.supplement.text-keeps-files: a step move with the text keeps the built files', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)

    const result = await updateClaim(db, claim.id, { wizardStep: 3, supplementText: 'Bổ sung thêm' })
    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ wizardStep: 3, bundleFileIds: ['bundle-1', 'bundle-2'] })
  })

  it('claim-submission.supplement.undo-clears: undoing a rejection of a need_info claim with built files restores need_info with bundleFileIds empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await needInfoWithBuiltBundle(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Từ chối' }, { note: 'Từ chối' })
    await db.outbox.clear()

    const undone = await undoOutcome(db, claim.id)
    expect(undone.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'need_info', bundleFileIds: [] })
    expect((await db.files.get('bundle-1'))?.deleted).toBe(1)
    expect((await db.files.get('bundle-2'))?.deleted).toBe(1)
    expect((await outboxTypes(db)).filter((type) => type === 'file.delete')).toHaveLength(2)
  })
})

describe('claim-tracking.correct: undoing the latest recorded outcome', () => {
  it('claim-tracking.correct.rejected-to-approved: after undoing a mistaken rejection the claim can be approved, with no rejected entry left', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Ghi nhầm' }, { note: 'Ghi nhầm' })

    const undone = await undoOutcome(db, claim.id)
    expect(undone.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', rejectionReason: null })

    const approved = await setStatus(db, claim.id, 'approved', { approvedAmount: 750000 }, { amount: 750000 })
    expect(approved.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'approved', approvedAmount: 750000, rejectionReason: null })
    const statuses = (await listClaimEvents(db, claim.id)).map((e) => e.status)
    expect(statuses).toEqual(['ready', 'submitted', 'approved'])
  })

  it('claim-tracking.correct.restore-request: undoing a rejection restores need_info and its request note', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'need_info', { rejectionReason: 'Bổ sung giấy ra viện' }, { note: 'Bổ sung giấy ra viện' })
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Từ chối' }, { note: 'Từ chối' })

    const undone = await undoOutcome(db, claim.id)
    expect(undone.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'need_info', rejectionReason: 'Bổ sung giấy ra viện' })
  })

  it('claim-tracking.correct.paid: undoing paid restores partially_approved with its amount and reason', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(
      db,
      claim.id,
      'partially_approved',
      { approvedAmount: 500000, rejectionReason: 'Thuốc bổ' },
      { note: 'Thuốc bổ', amount: 500000 },
    )
    await setStatus(db, claim.id, 'paid')

    const undone = await undoOutcome(db, claim.id)
    expect(undone.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({
      status: 'partially_approved',
      approvedAmount: 500000,
      rejectionReason: 'Thuốc bổ',
    })
  })

  it('claim-tracking.correct.not-submission: undoOutcome refuses a submitted claim and writes nothing', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    const eventsBefore = (await listClaimEvents(db, claim.id)).length
    await db.outbox.clear()

    const result = await undoOutcome(db, claim.id)
    expect(result).toEqual({ ok: false, errors: { status: 'error.undoUnavailable' } })
    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted' })
    expect(await listClaimEvents(db, claim.id)).toHaveLength(eventsBefore)
    expect(await outboxTypes(db)).toEqual([])
  })

  it('claim-tracking.correct.not-submission: undoOutcome on an unknown claim returns error.claimNotFound', async () => {
    const db = freshDb()
    await seedPersons(db)

    const result = await undoOutcome(db, 'missing-claim')
    expect(result).toEqual({ ok: false, errors: { id: 'error.claimNotFound' } })
  })

  it('claim-tracking.correct.offline: undoing offline stores the claim and the soft-deleted event and queues claim.upsert and claimEvent.upsert', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Ghi nhầm' }, { note: 'Ghi nhầm' })
    const rejectedEvent = (await listClaimEvents(db, claim.id)).at(-1)!
    await db.outbox.clear()

    setOnline(false)
    const result = await undoOutcome(db, claim.id)
    expect(result.ok).toBe(true)

    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'submitted', rejectionReason: null })
    expect((await db.claimEvents.get(rejectedEvent.id))?.deleted).toBe(1)
    expect((await outboxTypes(db)).sort()).toEqual(['claim.upsert', 'claimEvent.upsert'])
  })

  it('claim-tracking.correct.offline: a failing outbox write rolls the undo back', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Ghi nhầm' }, { note: 'Ghi nhầm' })

    const add = vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    await expect(undoOutcome(db, claim.id)).rejects.toThrow('quota exceeded')
    add.mockRestore()

    expect(await getClaim(db, claim.id)).toMatchObject({ status: 'rejected', rejectionReason: 'Ghi nhầm' })
    const events = await listClaimEvents(db, claim.id)
    expect(events.at(-1)?.status).toBe('rejected')
  })

  it('claim-tracking.correct.resync: an undo made offline is flushed by one sync and the outbox ends empty', async () => {
    const db = freshDb()
    await seedPersons(db)
    const claim = await submittedClaimWithTotal(db)
    await setStatus(db, claim.id, 'rejected', { rejectionReason: 'Ghi nhầm' }, { note: 'Ghi nhầm' })
    await db.outbox.clear()

    const pushed: OutboxOp[][] = []
    const adapter: SyncAdapter = {
      name: 'test',
      async push(ops) {
        pushed.push(ops)
        return { ok: ops.map((o) => o.id), failed: [] }
      },
    }
    const engine = createSyncEngine(db, adapter)

    setOnline(false)
    expect((await undoOutcome(db, claim.id)).ok).toBe(true)
    expect(await db.outbox.count()).toBe(2)

    setOnline(true)
    await engine.flush()
    expect(pushed.flat().map((op) => op.type).sort()).toEqual(['claim.upsert', 'claimEvent.upsert'])
    expect(await db.outbox.count()).toBe(0)
  })
})
