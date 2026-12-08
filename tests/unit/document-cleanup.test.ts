import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import Dexie from 'dexie'
import { Blob as NodeBlob } from 'node:buffer'
import { AppDB } from '../../src/db/db'
import type { Person, StoredFile } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Claim, ClaimStatus } from '../../src/domain/claim-types'
import { planCleanup } from '../../src/data/document-cleanup'

// fake-indexeddb keeps Node's native Blob intact (same swap as the other repo tests).
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

const NOW = 1_800_000_000_000
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const OLD = NOW - 2 * DAY
const HOLDER = 'person-holder'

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
    updatedAt: OLD,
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

function claim(id: string, status: ClaimStatus, overrides: Partial<Claim> = {}): Claim {
  return {
    id,
    personId: HOLDER,
    type: 'outpatient',
    status,
    treatmentDate: '2026-11-20',
    facilityId: null,
    facilityName: 'Phòng khám ABC',
    reason: 'khám tổng quát',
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
    updatedAt: 1,
    archivedAt: null,
    archivedDocuments: [],
    deleted: 0,
    ...overrides,
  }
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

describe('document cleanup: planCleanup (read-only)', () => {
  it('document-library.cleanup.no-claim: a live document with claimId null changed 2 days ago is planned with its owned bytes; a deleted one is not', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([
      document('d-unused', { fileIds: ['f-1'] }),
      document('d-gone', { fileIds: ['f-2'], deleted: 1 }),
    ])
    await db.files.bulkPut([file('f-1', 'document', 'd-unused', 700), file('f-2', 'document', 'd-gone', 900)])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-unused'])
    expect(plan.count).toBe(1)
    expect(plan.bytes).toBe(700)
  })

  it('document-library.cleanup.recent: a document changed exactly 24 h ago is kept; one changed 24 h plus 1 ms ago is planned', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([
      document('d-hour', { updatedAt: NOW - HOUR, fileIds: ['f-h'] }),
      document('d-edge', { updatedAt: NOW - DAY, fileIds: ['f-e'] }),
      document('d-past', { updatedAt: NOW - DAY - 1, fileIds: ['f-p'] }),
    ])
    await db.files.bulkPut([
      file('f-h', 'document', 'd-hour', 10),
      file('f-e', 'document', 'd-edge', 10),
      file('f-p', 'document', 'd-past', 10),
    ])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-past'])
  })

  it('document-library.cleanup.deleted-claim: a recent live document whose claim on the device is deleted is planned', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.claims.put(claim('c-gone', 'draft', { deleted: 1 }))
    await db.documents.bulkPut([document('d-gone-claim', { claimId: 'c-gone', updatedAt: NOW - HOUR, fileIds: ['f-1'] })])
    await db.files.put(file('f-1', 'document', 'd-gone-claim', 400))

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-gone-claim'])
    expect(plan.bytes).toBe(400)
  })

  it('document-library.cleanup.missing-claim: a live document whose claimId matches no claim on the device is kept', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([document('d-orphan', { claimId: 'c-not-here', fileIds: ['f-1'] })])
    await db.files.put(file('f-1', 'document', 'd-orphan', 400))

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.count).toBe(0)
    expect(plan.bytes).toBe(0)
  })

  it.each<[string, ClaimStatus, Partial<Claim>]>([
    ['draft', 'draft', {}],
    ['ready', 'ready', {}],
    ['need_info', 'need_info', {}],
    ['submitted', 'submitted', {}],
    ['archived paid', 'paid', { archivedAt: OLD }],
  ])('document-library.cleanup.live-claims: a document of a live %s claim is kept', async (_label, status, overrides) => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.claims.put(claim('c-live', status, overrides))
    await db.documents.bulkPut([document('d-live', { claimId: 'c-live', fileIds: ['f-1'] })])
    await db.files.put(file('f-1', 'document', 'd-live', 400))

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.bytes).toBe(0)
  })

  it('document-library.cleanup.built-file: an unused document with a file in a live claim bundleFileIds is kept with all its files', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.claims.put(claim('c-built', 'ready', { bundleFileIds: ['bf-1'] }))
    await db.documents.bulkPut([document('d-built', { fileIds: ['bf-1', 'f-2'] })])
    await db.files.bulkPut([file('bf-1', 'document', 'd-built', 100), file('f-2', 'document', 'd-built', 100)])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.bytes).toBe(0)
  })

  it('document-library.cleanup.last-submitted: an unused document with a file in a live claim lastSubmittedFileIds is kept with all its files', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.claims.put(claim('c-sent', 'submitted', { lastSubmittedFileIds: ['ls-1'] }))
    await db.documents.bulkPut([document('d-sent', { fileIds: ['ls-1', 'f-2'] })])
    await db.files.bulkPut([file('ls-1', 'document', 'd-sent', 100), file('f-2', 'document', 'd-sent', 100)])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.bytes).toBe(0)
  })

  it('document-library.cleanup.card-reference: an unused document whose file is a live person cardFrontFileId or cardBackFileId is kept', async () => {
    const db = freshDb()
    await db.persons.bulkPut([
      person(HOLDER, { cardFrontFileId: 'cf-1' }),
      person('person-2', { cardBackFileId: 'cb-1' }),
    ])
    await db.documents.bulkPut([
      document('d-front', { fileIds: ['cf-1'] }),
      document('d-back', { fileIds: ['cb-1'] }),
    ])
    await db.files.bulkPut([file('cf-1', 'document', 'd-front', 100), file('cb-1', 'document', 'd-back', 100)])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.bytes).toBe(0)
  })

  it('document-library.cleanup.shared-file: an unused document sharing a file with a live claim lastSubmittedFileIds is kept with its files and the card file', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER, { cardFrontFileId: 'cf-9' }))
    await db.claims.put(claim('c-shared', 'submitted', { lastSubmittedFileIds: ['sh-2'] }))
    await db.documents.bulkPut([document('d-shared', { fileIds: ['sh-1', 'sh-2'] })])
    await db.files.bulkPut([
      file('sh-1', 'document', 'd-shared', 100),
      file('sh-2', 'document', 'd-shared', 100),
      file('cf-9', 'document', 'd-card', 100),
    ])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual([])
    expect(plan.bytes).toBe(0)
  })

  it('document-library.cleanup.dead-references: an unused document whose file is referenced only by a deleted claim or a deleted person is planned', async () => {
    const db = freshDb()
    await db.persons.bulkPut([
      person(HOLDER),
      person('person-dead', { deleted: 1, cardFrontFileId: 'dr-2' }),
    ])
    await db.claims.put(claim('c-dead', 'submitted', { deleted: 1, bundleFileIds: ['dr-1'] }))
    await db.documents.bulkPut([document('d-dead', { fileIds: ['dr-1', 'dr-2'] })])
    await db.files.bulkPut([file('dr-1', 'document', 'd-dead', 300), file('dr-2', 'document', 'd-dead', 200)])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-dead'])
    expect(plan.bytes).toBe(500)
  })

  it('document-library.cleanup.owned-files-only: only files owned by the planned document count toward bytes', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([document('d-own', { fileIds: ['own-1', 'foreign-claim', 'foreign-doc'] })])
    await db.files.bulkPut([
      file('own-1', 'document', 'd-own', 100),
      file('foreign-claim', 'claim', 'c-x', 1000, 'bundle'),
      file('foreign-doc', 'document', 'd-other', 1000),
    ])

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-own'])
    expect(plan.bytes).toBe(100)
  })

  it('document-library.cleanup.no-claim: planCleanup writes nothing (every table unchanged, no outbox op)', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.claims.put(claim('c-gone', 'draft', { deleted: 1 }))
    await db.documents.bulkPut([
      document('d-unused', { fileIds: ['f-1'] }),
      document('d-claim', { claimId: 'c-gone', updatedAt: NOW - HOUR, fileIds: ['f-2'] }),
    ])
    await db.files.bulkPut([file('f-1', 'document', 'd-unused', 700), file('f-2', 'document', 'd-claim', 300)])
    await db.settings.put({ key: 'cleanup.consent', value: false, updatedAt: 1 })
    const before = await snapshot(db)

    const plan = await planCleanup(db, NOW)

    expect(plan.documentIds).toEqual(['d-claim', 'd-unused'])
    expect(plan.bytes).toBe(1000)
    expect(await snapshot(db)).toEqual(before)
    expect(await db.outbox.count()).toBe(0)
  })
})
