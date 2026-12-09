import { render, screen, fireEvent, waitFor } from '@testing-library/preact'
import { Blob as NodeBlob } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CleanupNotice } from '../../src/ui/CleanupNotice'
import { BackupSection } from '../../src/ui/BackupSection'
import { HomePage } from '../../src/pages/HomePage'
import { db } from '../../src/db/db'
import type { AppDB } from '../../src/db/db'
import { createAccount } from '../../src/data/account-repo'
import { accountState, loadAccount } from '../../src/data/account-state'
import { resetDatasetCache } from '../../src/data/datasets'
import type { Person, PersonInput, StoredFile } from '../../src/domain/types'
import type { DocumentRecord } from '../../src/domain/document-types'
import { CONSENT_KEY, cleanupRemoved } from '../../src/data/document-cleanup'

// fake-indexeddb keeps Node's native Blob intact (same swap as the cleanup repo tests).
beforeAll(() => {
  vi.stubGlobal('Blob', NodeBlob)
})
afterAll(() => {
  vi.unstubAllGlobals()
})

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
const OLD = NOW - 2 * DAY
const HOLDER = 'person-holder'
const TITLE = 'Chứng từ cũ không thuộc hồ sơ nào'

function person(): Person {
  return {
    id: HOLDER,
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

function file(id: string, ownerId: string, bytes: number): StoredFile {
  return {
    id,
    ownerType: 'document',
    ownerId,
    kind: 'document',
    mime: 'image/jpeg',
    blob: new NodeBlob(['x'], { type: 'image/jpeg' }) as unknown as Blob,
    bytes,
    sha256: 'abc',
    createdAt: 1,
    updatedAt: 1,
    deleted: 0,
  }
}

/** Five unused documents of 2 580 000 bytes each (12,3 MB in total), plus one recent document that must stay. */
async function seedUnused(): Promise<void> {
  await db.persons.put(person())
  const old = ['d-1', 'd-2', 'd-3', 'd-4', 'd-5'].map((id, i) => document(id, { fileIds: [`f-${i}`] }))
  const recent = document('d-recent', { fileIds: ['f-recent'], updatedAt: NOW })
  await db.documents.bulkPut([...old, recent])
  await db.files.bulkPut([
    ...old.map((d, i) => file(`f-${i}`, d.id, 2_580_000)),
    file('f-recent', recent.id, 500),
  ])
}

/** Every table with file blobs reduced to metadata and size, so a whole-database comparison is exact. */
async function snapshot(database: AppDB): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const table of database.tables) {
    const rows = await table.toArray()
    out[table.name] =
      table.name === 'files'
        ? (rows as StoredFile[]).map(({ blob, ...meta }) => ({ ...meta, size: blob.size }))
        : rows
  }
  return out
}

/** Trang chủ reads the administrator's reply times over fetch; serve them from public/ like the app does. */
function serveFromPublic(input: string | URL | Request): Promise<Response> {
  const path = new URL(String(input), 'http://localhost').pathname
  const body = readFileSync(join(process.cwd(), 'public', path))
  return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }))
}

const holderInput = (): PersonInput => ({
  role: 'holder',
  relation: 'self',
  memberType: 'employee',
  fullName: 'Nguyễn Văn A',
  dateOfBirth: '1990-05-01',
  idNumber: null,
  phone: null,
  email: null,
  address: null,
  employeeCode: null,
  jobTitle: null,
  tier: 2,
  policyholderName: null,
  contractCode: null,
  cardNumber: null,
  cardValidFrom: null,
  cardValidTo: null,
  bank: null,
})

beforeEach(async () => {
  resetDatasetCache()
  vi.stubGlobal('fetch', vi.fn(serveFromPublic))
  accountState.value = { status: 'loading' }
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
  cleanupRemoved.value = null
  window.location.hash = '#/'
})

describe('document-library.cleanup notice', () => {
  it('document-library.cleanup.notice-first: without consent nothing is deleted and the box shows the count and size, again on every open', async () => {
    await seedUnused()
    const before = await snapshot(db)

    const first = render(<CleanupNotice />)
    expect(await screen.findByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(
      screen.getByText('Có 5 chứng từ cũ không thuộc hồ sơ nào (12,3 MB). Ứng dụng sẽ tự xóa chúng; đã xóa thì không khôi phục được.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sao lưu trước' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Xóa ngay' })).toBeEnabled()
    first.unmount()

    // A new open shows the box again: no implicit consent.
    render(<CleanupNotice />)
    expect(await screen.findByRole('region', { name: TITLE })).toBeInTheDocument()

    expect(await snapshot(db)).toEqual(before)
    expect(await db.settings.get(CONSENT_KEY)).toBeUndefined()
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.cleanup.notice-first: a device with nothing unused shows no box', async () => {
    await db.persons.put(person())
    render(<CleanupNotice />)
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
    expect(screen.queryByRole('button', { name: 'Xóa ngay' })).toBeNull()
  })

  it('document-library.cleanup.notice-consent: "Xóa ngay" stores consent, deletes the 5 unused documents and replaces the box with a dismissible status line', async () => {
    await seedUnused()
    render(<CleanupNotice />)
    fireEvent.click(await screen.findByRole('button', { name: 'Xóa ngay' }))

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Đã tự xóa 5 chứng từ cũ không thuộc hồ sơ nào.')
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull()

    // Deleted: the 5 unused documents, their bytes and a queued delete each.
    for (const id of ['d-1', 'd-2', 'd-3', 'd-4', 'd-5']) expect((await db.documents.get(id))?.deleted).toBe(1)
    for (let i = 0; i < 5; i++) {
      const stored = await db.files.get(`f-${i}`)
      expect(stored?.bytes).toBe(0)
      expect(stored?.deleted).toBe(1)
    }
    const ops = await db.outbox.toArray()
    expect(ops.filter((op) => op.type === 'document.delete')).toHaveLength(5)
    // Kept: the recent document with its bytes, and the holder.
    expect((await db.documents.get('d-recent'))?.deleted).toBe(0)
    expect((await db.files.get('f-recent'))?.bytes).toBe(500)
    expect((await db.persons.get(HOLDER))?.deleted).toBe(0)

    // Consent is stored for this device.
    expect((await db.settings.get(CONSENT_KEY))?.value).toBe(true)

    // Dismissible.
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it('document-library.cleanup.notice-backup: "Sao lưu trước" opens the Tài khoản backup section and deletes nothing', async () => {
    await seedUnused()
    const before = await snapshot(db)
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll

    render(<CleanupNotice />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sao lưu trước' }))

    expect(window.location.hash).toBe('#/account')
    expect(await snapshot(db)).toEqual(before)
    expect(await db.settings.get(CONSENT_KEY)).toBeUndefined()

    // The account page mounts the backup section, which scrolls to itself once.
    render(<BackupSection />)
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1))
  })
})

describe('document-library.cleanup placement', () => {
  it('document-library.cleanup.notice-first: Trang chủ shows the box between the summary card and the shortcuts', async () => {
    const account = await createAccount(db, holderInput(), '2026-11-26')
    if (!account.ok) throw new Error('seed failed')
    await loadAccount(db)
    await seedUnused()

    render(<HomePage today="2026-11-26" />)

    const region = await screen.findByRole('region', { name: TITLE })
    const summary = screen.getByRole('heading', { level: 2, name: 'Nguyễn Văn A' })
    const shortcut = screen.getByRole('link', { name: 'Thẻ bảo hiểm' })
    expect(summary.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(region.compareDocumentPosition(shortcut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
