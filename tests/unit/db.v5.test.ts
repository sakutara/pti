import { describe, it, expect, afterEach } from 'vitest'
import Dexie from 'dexie'
import { AppDB } from '../../src/db/db'
import type { Person } from '../../src/domain/types'

const opened: AppDB[] = []
const names: string[] = []

function freshName() {
  const name = 't-' + crypto.randomUUID()
  names.push(name)
  return name
}

function freshDb(name = freshName()) {
  const db = new AppDB(name)
  opened.push(db)
  return db
}

afterEach(async () => {
  for (const db of opened.splice(0)) db.close()
  for (const name of names.splice(0)) await Dexie.delete(name)
})

function person(id: string, over: Partial<Person>): Person {
  return {
    id,
    accountId: 'acc-1',
    role: 'holder',
    relation: 'self',
    memberType: 'employee',
    fullName: 'Nguyễn Văn A',
    dateOfBirth: '1990-05-01',
    idNumber: '079090000001',
    phone: '0900000001',
    email: 'a@example.com',
    address: 'Số 1 Lê Lợi',
    employeeCode: 'NV-001',
    jobTitle: 'Kỹ sư',
    tier: 2,
    policyholderName: 'Công ty Mẫu',
    contractCode: 'HD-1',
    cardNumber: 'C-1',
    cardValidFrom: '2026-01-01',
    cardValidTo: '2026-12-31',
    cardFrontFileId: null,
    cardBackFileId: null,
    bank: { bankName: 'Vietcombank', accountName: 'NGUYEN VAN A', accountNumber: '0123' },
    updatedAt: 1,
    deleted: 0,
    ...over,
  }
}

/** Version 1 to 4 schema, copied from the history in src/db/db.ts. */
function openV4(name: string) {
  const v4 = new Dexie(name)
  v4.version(1).stores({ settings: 'key', outbox: 'id, createdAt' })
  v4.version(2).stores({
    settings: 'key',
    outbox: 'id, createdAt',
    account: 'id, updatedAt',
    persons: 'id, accountId, updatedAt',
    files: 'id, [ownerType+ownerId], sha256, updatedAt',
  })
  v4.version(3).stores({ documents: 'id, personId, claimId, category, updatedAt' })
  v4.version(4).stores({
    claims: 'id, personId, status, treatmentDate, updatedAt',
    claimEvents: 'id, claimId, at, updatedAt',
  })
  return v4
}

describe('account.person.minimal-upgrade: Dexie v5 schema', () => {
  it('account.person.minimal-upgrade: db.verno is 5 after opening a v4 database', async () => {
    const name = freshName()
    const v4 = openV4(name)
    await v4.open()
    v4.close()

    const upgraded = freshDb(name)
    await upgraded.open()
    expect(upgraded.verno).toBe(5)
  })

  it('account.person.minimal-upgrade: a v4 dependent loses ID number, address, phone and bank; the holder keeps phone', async () => {
    const name = freshName()
    const v4 = openV4(name)
    await v4.open()
    await v4.table('persons').bulkPut([
      person('dep-1', {
        role: 'dependent',
        relation: 'child',
        memberType: 'sponsored',
        fullName: 'Lê Văn C',
        employeeCode: 'NV-009',
        jobTitle: 'Học sinh',
        email: 'c@example.com',
      }),
      person('holder-1', {}),
    ])
    v4.close()

    const upgraded = freshDb(name)
    await upgraded.open()

    const dep = await upgraded.persons.get('dep-1')
    expect(dep).toMatchObject({
      fullName: 'Lê Văn C',
      policyholderName: 'Công ty Mẫu',
      contractCode: 'HD-1',
      cardNumber: 'C-1',
      cardValidFrom: '2026-01-01',
      cardValidTo: '2026-12-31',
      idNumber: null,
      address: null,
      phone: null,
      email: null,
      employeeCode: null,
      jobTitle: null,
      bank: null,
    })

    const holder = await upgraded.persons.get('holder-1')
    expect(holder).toMatchObject({
      idNumber: null,
      address: null,
      phone: '0900000001',
      email: 'a@example.com',
      employeeCode: 'NV-001',
      jobTitle: 'Kỹ sư',
      bank: { bankName: 'Vietcombank', accountName: 'NGUYEN VAN A', accountNumber: '0123' },
    })
  })
})
