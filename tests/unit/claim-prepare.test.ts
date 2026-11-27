import { describe, it, expect, afterEach, beforeEach, afterAll, vi } from 'vitest'
import Dexie from 'dexie'
import { Blob as NodeBlob } from 'node:buffer'
import { AppDB } from '../../src/db/db'
import type { Person } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Facility } from '../../src/domain/facilities-schema'
import { createDraft, getClaim } from '../../src/data/claims-repo'
import { prepareClaim, readingProgress } from '../../src/data/claim-prepare'
import ocrDocs from '../fixtures/ocr-docs.json'

// fake-indexeddb keeps Node's native Blob intact (same swap as the other repo tests).
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

const HOLDER = 'person-holder'
const CHILD = 'person-child'
const TODAY = '2026-11-27'

const opened: AppDB[] = []
const names: string[] = []

function freshDb(): AppDB {
  const name = 'cp-' + crypto.randomUUID()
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

function facility(id: string, name: string, blacklisted = false): Facility {
  return {
    id,
    name,
    nameEn: null,
    phone: null,
    address: 'Số 12 Đường Mẫu, Hà Nội',
    provinceCode: null,
    provinceName: null,
    hours: null,
    specialty: null,
    inpatient: true,
    outpatient: true,
    dental: false,
    blacklisted,
    network: 'pti',
  }
}

const FACILITIES = [facility('f1', 'Bệnh viện Đa khoa Mẫu Hà Nội')]

function doc(id: string, claimId: string | null, overrides: Partial<DocumentRecord>): DocumentRecord {
  return {
    id,
    personId: HOLDER,
    claimId,
    category: 'other',
    fileIds: [],
    docDate: null,
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'done',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
    ...overrides,
  }
}

async function seedClaim(db: AppDB, personId = HOLDER, type: 'outpatient' | 'optical' = 'outpatient') {
  await db.persons.put(person(HOLDER))
  await db.persons.put(person(CHILD, { role: 'dependent', relation: 'child', memberType: 'sponsored' }))
  const created = await createDraft(db, { personId, type }, TODAY)
  if (!created.ok) throw new Error(JSON.stringify(created.errors))
  return created.claim
}

async function seedPages(db: AppDB, claimId: string) {
  await db.documents.put(
    doc('rx', claimId, {
      category: 'prescription',
      docDate: '2026-11-15',
      ocrText: ocrDocs.prescription.join('\n'),
      createdAt: 1,
    }),
  )
  await db.documents.put(
    doc('inv', claimId, {
      category: 'invoice',
      docDate: '2026-11-15',
      amount: 1250000,
      amountSource: 'ocr',
      ocrText: ocrDocs.einvoice.join('\n'),
      createdAt: 2,
    }),
  )
}

describe('document-ocr.queue.claim-pages: a claim is pre-filled from its pages', () => {
  let db: AppDB
  beforeEach(() => {
    db = freshDb()
  })

  it('document-ocr.queue.claim-pages: fills type, dates, facility, diagnosis and reason, moves to step 2', async () => {
    const claim = await seedClaim(db)
    await seedPages(db, claim.id)

    const result = await prepareClaim(db, claim.id, FACILITIES, TODAY)

    expect(result.ok).toBe(true)
    expect(await getClaim(db, claim.id)).toMatchObject({
      type: 'outpatient',
      treatmentDate: '2026-11-15',
      facilityId: 'f1',
      facilityName: 'Bệnh viện Đa khoa Mẫu Hà Nội',
      diagnosis: 'J02.9 - Viêm họng cấp, không xác định',
      reason: 'Viêm họng cấp',
      wizardStep: 2,
    })
    const ops = (await db.outbox.toArray()).map((op) => op.type)
    expect(ops).toContain('claim.upsert')
  })

  it('document-ocr.queue.claim-pages: an optical reading of a dependent becomes outpatient, the holder keeps optical', async () => {
    const optical = ['Đo thị lực', 'Mua gọng kính cận']
    const dependent = await seedClaim(db, CHILD)
    await db.documents.put(doc('lens', dependent.id, { category: 'other', docDate: '2026-11-15', ocrText: optical.join('\n') }))
    const holder = await seedClaim(db, HOLDER)
    await db.documents.put(doc('lens2', holder.id, { category: 'other', docDate: '2026-11-15', ocrText: optical.join('\n') }))

    expect((await prepareClaim(db, dependent.id, FACILITIES, TODAY)).ok).toBe(true)
    expect((await prepareClaim(db, holder.id, FACILITIES, TODAY)).ok).toBe(true)

    expect((await getClaim(db, dependent.id))!.type).toBe('outpatient')
    expect((await getClaim(db, holder.id))!.type).toBe('optical')
  })

  it('document-ocr.queue.claim-pages: a missing claim is reported as not found', async () => {
    const result = await prepareClaim(db, 'nope', FACILITIES, TODAY)
    expect(result).toEqual({ ok: false, errors: { id: 'error.claimNotFound' } })
  })
})

describe('document-ocr.queue.claim-pages: reading progress of a claim', () => {
  let db: AppDB
  beforeEach(() => {
    db = freshDb()
  })

  it('document-ocr.queue.claim-pages: counts the live pages of the claim and those still pending', async () => {
    const claim = await seedClaim(db)
    await seedPages(db, claim.id)
    await db.documents.put(doc('wait', claim.id, { ocrStatus: 'pending', createdAt: 3 }))
    await db.documents.put(doc('gone', claim.id, { ocrStatus: 'pending', deleted: 1, createdAt: 4 }))
    await db.documents.put(doc('elsewhere', null, { ocrStatus: 'pending', createdAt: 5 }))

    expect(await readingProgress(db, claim.id)).toEqual({ total: 3, pending: 1 })
  })
})
