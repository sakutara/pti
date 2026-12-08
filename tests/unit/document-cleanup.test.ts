import { describe, it, expect, afterEach, afterAll, beforeEach, vi } from 'vitest'
import Dexie from 'dexie'
import { Blob as NodeBlob } from 'node:buffer'
import { strFromU8, unzipSync } from 'fflate'
import { AppDB } from '../../src/db/db'
import type { Person, StoredFile } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Claim, ClaimStatus } from '../../src/domain/claim-types'
import {
  planCleanup,
  cleanupDocuments,
  grantCleanupConsent,
  getLastCleanup,
  cleanupRemoved,
} from '../../src/data/document-cleanup'
import { exportBackup, importBackup } from '../../src/data/backup'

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

const LAST_MONTH = NOW - 30 * DAY

describe('document cleanup: cleanupDocuments (consent, delete, bytes, log)', () => {
  beforeEach(() => {
    cleanupRemoved.value = null
  })

  it('document-library.cleanup.no-consent: without consent no document is deleted and a deleted file only loses its bytes', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.put(document('d-unused', { fileIds: ['f-1'] }))
    await db.files.bulkPut([
      file('f-1', 'document', 'd-unused', 700),
      { ...file('f-old', 'document', 'd-gone', 900000), deleted: 1, updatedAt: 5 },
    ])

    const result = await cleanupDocuments(db, NOW)

    expect(result).toEqual({ documentIds: [], count: 0, bytes: 0 })
    const doc = await db.documents.get('d-unused')
    expect(doc?.deleted).toBe(0)
    expect(doc?.updatedAt).toBe(OLD)
    const kept = await db.files.get('f-1')
    expect(kept?.deleted).toBe(0)
    expect(kept?.bytes).toBe(700)
    expect(kept?.blob.size).toBe(700)
    const old = await db.files.get('f-old')
    expect(old?.bytes).toBe(0)
    expect(old?.blob.size).toBe(0)
    expect(old?.updatedAt).toBe(5)
    expect(await db.outbox.count()).toBe(0)
    expect(cleanupRemoved.value).toBeNull()
    expect(await getLastCleanup(db)).toBeNull()
  })

  it('document-library.cleanup.restore-no-consent: a backup with 2 unused documents restores without deleting them and without importing consent or the log', async () => {
    const source = freshDb()
    await source.persons.put(person(HOLDER))
    await source.documents.bulkPut([
      document('d-a', { fileIds: ['f-a'], updatedAt: LAST_MONTH }),
      document('d-b', { fileIds: ['f-b'], updatedAt: LAST_MONTH }),
    ])
    await source.files.bulkPut([file('f-a', 'document', 'd-a', 10), file('f-b', 'document', 'd-b', 10)])
    await grantCleanupConsent(source, NOW)
    await source.settings.put({ key: 'cleanup.last', value: { at: NOW - DAY, count: 1 }, updatedAt: NOW - DAY })
    const { blob } = await exportBackup(source, new Date(NOW))

    const target = freshDb()
    await importBackup(target, blob)

    expect(await target.settings.get('cleanup.consent')).toBeUndefined()
    expect(await getLastCleanup(target)).toBeNull()
    const result = await cleanupDocuments(target, NOW)
    expect(result.count).toBe(0)
    const docs = await target.documents.bulkGet(['d-a', 'd-b'])
    expect(docs.map((d) => d?.deleted)).toEqual([0, 0])
    expect((await target.files.get('f-a'))?.blob.size).toBe(10)
    expect((await target.files.get('f-b'))?.blob.size).toBe(10)
    expect((await target.outbox.toArray()).filter((o) => o.type.endsWith('.delete'))).toEqual([])
  })

  it('document-library.cleanup.owned-files-only: an unused document deletes only its own files; other owners and other documents keep bytes with no op', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([
      document('d-u', { fileIds: ['f-own', 'f-claim', 'f-other-doc'] }),
      document('d-other', { fileIds: [], updatedAt: NOW }),
    ])
    await db.files.bulkPut([
      file('f-own', 'document', 'd-u', 100),
      file('f-claim', 'claim', 'c-x', 200),
      file('f-other-doc', 'document', 'd-other', 300),
    ])
    await grantCleanupConsent(db, NOW)

    const result = await cleanupDocuments(db, NOW)

    expect(result).toEqual({ documentIds: ['d-u'], count: 1, bytes: 100 })
    expect((await db.documents.get('d-u'))?.deleted).toBe(1)
    expect((await db.files.get('f-own'))?.blob.size).toBe(0)
    expect((await db.files.get('f-own'))?.deleted).toBe(1)
    for (const id of ['f-claim', 'f-other-doc']) {
      const f = await db.files.get(id)
      expect(f?.deleted).toBe(0)
      expect(f?.bytes).toBe(id === 'f-claim' ? 200 : 300)
      expect(f?.blob.size).toBe(id === 'f-claim' ? 200 : 300)
    }
    const ops = await db.outbox.toArray()
    expect(ops.map((o) => `${o.type}:${o.entityId}`).sort()).toEqual(['document.delete:d-u', 'file.delete:f-own'])
    expect((await db.documents.get('d-other'))?.deleted).toBe(0)
  })

  it('document-library.cleanup.card-files: live and replaced card files of a person keep their bytes and get no op', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER, { cardFrontFileId: 'card-live' }))
    await db.files.bulkPut([
      { ...file('card-live', 'person', HOLDER, 500, 'card-front'), updatedAt: 2 },
      { ...file('card-old', 'person', HOLDER, 300, 'card-front'), deleted: 1, updatedAt: 3 },
    ])
    await db.documents.put(document('d-unused', { fileIds: ['f-1'] }))
    await db.files.put(file('f-1', 'document', 'd-unused', 40))
    await grantCleanupConsent(db, NOW)

    const result = await cleanupDocuments(db, NOW)

    expect(result.documentIds).toEqual(['d-unused'])
    const live = await db.files.get('card-live')
    expect(live?.bytes).toBe(500)
    expect(live?.blob.size).toBe(500)
    expect(live?.updatedAt).toBe(2)
    const old = await db.files.get('card-old')
    expect(old?.bytes).toBe(300)
    expect(old?.blob.size).toBe(300)
    expect(old?.updatedAt).toBe(3)
    const ops = await db.outbox.toArray()
    expect(ops.some((o) => o.entityId === 'card-live' || o.entityId === 'card-old')).toBe(false)
  })

  it('document-library.cleanup.old-deleted-bytes: a deleted document or claim file keeps its record, updatedAt and no op while its bytes become 0', async () => {
    const db = freshDb()
    await db.files.bulkPut([
      { ...file('f-old', 'document', 'd-gone', 900000), deleted: 1, updatedAt: 5 },
      { ...file('f-claim-old', 'claim', 'c-gone', 120), deleted: 1, updatedAt: 6 },
    ])
    await grantCleanupConsent(db, NOW)

    await cleanupDocuments(db, NOW)

    for (const [id, updatedAt] of [['f-old', 5], ['f-claim-old', 6]] as const) {
      const f = await db.files.get(id)
      expect(f?.deleted).toBe(1)
      expect(f?.bytes).toBe(0)
      expect(f?.blob.size).toBe(0)
      expect(f?.updatedAt).toBe(updatedAt)
    }
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.cleanup.rerun: a document and its file are deleted and queued only once, even when two runs overlap', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([document('d-1', { fileIds: ['f-1'] }), document('d-2', { fileIds: ['f-2'] })])
    await db.files.bulkPut([file('f-1', 'document', 'd-1', 10), file('f-2', 'document', 'd-2', 20)])
    await grantCleanupConsent(db, NOW)

    const [first, second] = await Promise.all([cleanupDocuments(db, NOW), cleanupDocuments(db, NOW)])

    expect(first.documentIds).toEqual(['d-1', 'd-2'])
    expect(second).toEqual(first)
    const ops = await db.outbox.toArray()
    expect(ops.map((o) => `${o.type}:${o.entityId}`).sort()).toEqual([
      'document.delete:d-1',
      'document.delete:d-2',
      'file.delete:f-1',
      'file.delete:f-2',
    ])
    expect((await cleanupDocuments(db, NOW)).count).toBe(0)
    expect(await db.outbox.count()).toBe(4)
  })

  it('document-library.cleanup.recheck: a document attached to a live claim before its delete transaction starts is kept with its files', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([document('d-r', { fileIds: ['f-r'] }), document('d-other', { fileIds: ['f-o'] })])
    await db.files.bulkPut([file('f-r', 'document', 'd-r', 11), file('f-o', 'document', 'd-other', 22)])
    await grantCleanupConsent(db, NOW)

    const result = await cleanupDocuments(db, NOW, {
      beforeEach: async (documentId) => {
        if (documentId !== 'd-r') return
        await db.claims.put(claim('c-live', 'draft'))
        await db.documents.update('d-r', { claimId: 'c-live' })
      },
    })

    expect(result.documentIds).toEqual(['d-other'])
    expect((await db.documents.get('d-r'))?.deleted).toBe(0)
    expect((await db.files.get('f-r'))?.blob.size).toBe(11)
    expect((await db.files.get('f-r'))?.deleted).toBe(0)
    const ops = await db.outbox.toArray()
    expect(ops.some((o) => o.entityId === 'd-r' || o.entityId === 'f-r')).toBe(false)
  })

  it('document-library.cleanup.offline: a failed write rolls back the document delete, its file delete and their ops together', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.put(document('d-1', { fileIds: ['f-1'] }))
    await db.files.put(file('f-1', 'document', 'd-1', 700))
    await grantCleanupConsent(db, NOW)
    vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('storage full'))

    await expect(cleanupDocuments(db, NOW)).rejects.toThrow('storage full')

    expect((await db.documents.get('d-1'))?.deleted).toBe(0)
    expect((await db.files.get('f-1'))?.deleted).toBe(0)
    expect((await db.files.get('f-1'))?.bytes).toBe(700)
    expect(await db.outbox.count()).toBe(0)
    expect(cleanupRemoved.value).toBeNull()
    vi.restoreAllMocks()
  })

  it('document-library.cleanup.resync: the deletes of 2 documents are queued as one op per record for the sync engine', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    await db.documents.bulkPut([document('d-1', { fileIds: ['f-1'] }), document('d-2', { fileIds: ['f-2'] })])
    await db.files.bulkPut([file('f-1', 'document', 'd-1', 10), file('f-2', 'document', 'd-2', 20)])
    await grantCleanupConsent(db, NOW)

    await cleanupDocuments(db, NOW)

    const ops = await db.outbox.orderBy('createdAt').toArray()
    expect(ops.map((o) => `${o.type}:${o.entityId}`)).toEqual([
      'file.delete:f-1',
      'document.delete:d-1',
      'file.delete:f-2',
      'document.delete:d-2',
    ])
    expect(ops.map((o) => o.payload)).toEqual([{ id: 'f-1' }, { id: 'd-1' }, { id: 'f-2' }, { id: 'd-2' }])
  })

  it('document-library.cleanup.notice-consent: consent is stored for this device only, then the 5 unused documents are deleted and logged', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    const docs = ['d-1', 'd-2', 'd-3', 'd-4', 'd-5'].map((id, i) => document(id, { fileIds: [`f-${i}`] }))
    await db.documents.bulkPut(docs)
    await db.files.bulkPut(docs.map((d, i) => file(`f-${i}`, 'document', d.id, 1000 + i)))
    expect((await planCleanup(db, NOW)).count).toBe(5)
    expect((await cleanupDocuments(db, NOW)).count).toBe(0)

    await grantCleanupConsent(db, NOW)
    const result = await cleanupDocuments(db, NOW)

    expect(result.count).toBe(5)
    expect(result.bytes).toBe(1000 + 1001 + 1002 + 1003 + 1004)
    expect(cleanupRemoved.value).toBe(5)
    expect(await getLastCleanup(db)).toEqual({ at: NOW, count: 5 })
    const { blob } = await exportBackup(db, new Date(NOW))
    const settings = JSON.parse(strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['tables/settings.json'])) as {
      key: string
    }[]
    expect(settings.map((s) => s.key)).not.toContain('cleanup.consent')
    expect(settings.map((s) => s.key)).not.toContain('cleanup.last')
  })

  it('document-library.cleanup.log: a run that deleted 3 documents is logged, and a later run that deletes nothing keeps that log', async () => {
    const db = freshDb()
    await db.persons.put(person(HOLDER))
    const docs = ['d-1', 'd-2', 'd-3'].map((id) => document(id, { fileIds: [`f-${id}`] }))
    await db.documents.bulkPut(docs)
    await db.files.bulkPut(docs.map((d) => file(`f-${d.id}`, 'document', d.id, 10)))
    await grantCleanupConsent(db, NOW)

    await cleanupDocuments(db, NOW)
    expect(await getLastCleanup(db)).toEqual({ at: NOW, count: 3 })
    await cleanupDocuments(db, NOW + DAY)

    expect(await getLastCleanup(db)).toEqual({ at: NOW, count: 3 })
  })
})
