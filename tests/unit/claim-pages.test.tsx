import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { Blob as NodeBlob } from 'node:buffer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startOcrQueue } from '../../src/data/ocr-queue'
import { db, newId, now } from '../../src/db/db'
import type { Claim } from '../../src/domain/claim-types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { StoredFile } from '../../src/domain/types'
import { ClaimPages } from '../../src/ui/wizard/ClaimPages'

// fake-indexeddb keeps Node's native Blob intact but drops jsdom Blob bytes (same as claim-wizard.test.tsx).
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

vi.mock('../../src/data/ocr-queue', () => ({ startOcrQueue: vi.fn(async () => {}) }))

URL.createObjectURL = vi.fn(() => 'blob:page')
URL.revokeObjectURL = vi.fn()

const CLAIM_ID = 'claim-pages-1'

function claimOf(over: Partial<Claim> = {}): Claim {
  return {
    id: CLAIM_ID,
    personId: 'person-1',
    type: 'outpatient',
    status: 'draft',
    treatmentDate: '2026-11-20',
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
    submittedAt: null,
    bundleFileIds: [],
    wizardStep: 2,
    sentVia: null,
    gmailThreadId: null,
    lastSubmittedFileIds: [],
    archivedAt: null,
    archivedDocuments: [],
    updatedAt: now(),
    deleted: 0,
    ...over,
  } as Claim
}

function docOf(over: Partial<DocumentRecord> & Pick<DocumentRecord, 'id'>): DocumentRecord {
  const t = now()
  return {
    personId: 'person-1',
    claimId: CLAIM_ID,
    category: 'prescription',
    fileIds: [],
    docDate: null,
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: t,
    updatedAt: t,
    deleted: 0,
    ...over,
  }
}

function fileOf(id: string, ownerId: string): StoredFile {
  const t = now()
  return {
    id,
    ownerType: 'document',
    ownerId,
    kind: 'document',
    mime: 'image/jpeg',
    blob: new Blob(['page-bytes'], { type: 'image/jpeg' }),
    bytes: 10,
    sha256: `sha-${id}`,
    createdAt: t,
    updatedAt: t,
    deleted: 0,
  }
}

/** Three pages of the claim: d-rx (Đơn thuốc, the one the tests remove), d-other and d-second. */
async function seedPages(): Promise<void> {
  await db.claims.put(claimOf())
  await db.documents.bulkPut([
    docOf({ id: 'd-first', category: 'other', fileIds: ['f-first'] }),
    docOf({ id: 'd-rx', category: 'prescription', fileIds: ['f-rx'] }),
    docOf({ id: 'd-second', category: 'other', fileIds: ['f-second'] }),
  ])
  await db.files.bulkPut([fileOf('f-first', 'd-first'), fileOf('f-rx', 'd-rx'), fileOf('f-second', 'd-second')])
}

function renderPages(onBeforeEdit = vi.fn(async () => {})) {
  render(<ClaimPages claimId={CLAIM_ID} readOnly={false} allowCategory onBeforeEdit={onBeforeEdit} />)
  return onBeforeEdit
}

// jsdom has no showModal/close behaviour for <dialog>: stub it the way a browser would.
beforeAll(() => {
  const proto = (globalThis.HTMLDialogElement ?? HTMLElement).prototype as HTMLDialogElement
  proto.showModal = function (this: HTMLElement) {
    this.setAttribute('open', '')
  } as HTMLDialogElement['showModal']
  proto.close = function (this: HTMLElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  } as HTMLDialogElement['close']
})

beforeEach(async () => {
  vi.mocked(startOcrQueue).mockClear()
  await Promise.all([db.claims.clear(), db.documents.clear(), db.files.clear(), db.outbox.clear()])
})

describe('document-library.remove: removing a page of the claim', () => {
  it('document-library.remove.confirm: removing a page after "Xóa" deletes it and its file, and leaves the other pages and files intact', async () => {
    await seedPages()
    const onBeforeEdit = renderPages()

    fireEvent.click(await screen.findByRole('button', { name: 'Bỏ trang Đơn thuốc' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Bỏ trang Đơn thuốc' })).getByRole('button', { name: 'Xóa' }))

    await waitFor(async () => {
      expect(await db.documents.get('d-rx')).toMatchObject({ deleted: 1, claimId: CLAIM_ID })
    })
    expect(onBeforeEdit).toHaveBeenCalledTimes(1)

    // What is removed: the page's file is emptied and deleted, with ops in the outbox.
    expect(await db.files.get('f-rx')).toMatchObject({ deleted: 1, bytes: 0 })
    const ops = await db.outbox.toArray()
    expect(ops.filter((op) => op.entityId === 'd-rx').map((op) => op.type)).toEqual(['document.delete'])
    expect(ops.filter((op) => op.entityId === 'f-rx').map((op) => op.type)).toEqual(['file.delete'])

    // What remains: the other two pages, their files and their ops.
    expect(await db.documents.get('d-first')).toMatchObject({ deleted: 0, claimId: CLAIM_ID })
    expect(await db.documents.get('d-second')).toMatchObject({ deleted: 0, claimId: CLAIM_ID })
    expect(await db.files.get('f-first')).toMatchObject({ deleted: 0, bytes: 10 })
    expect(await db.files.get('f-second')).toMatchObject({ deleted: 0, bytes: 10 })
    const remaining = ops.filter((op) => ['d-first', 'd-second', 'f-first', 'f-second'].includes(op.entityId))
    expect(remaining).toHaveLength(0)

    // The claim has 2 pages left on screen.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Bỏ trang Đơn thuốc' })).toBeNull()
    })
    expect(screen.getAllByRole('button', { name: /^Bỏ trang / })).toHaveLength(2)
  })

  it('document-library.remove.a11y: the icon-only remove control of a page is a button whose name includes the document name', async () => {
    await seedPages()
    renderPages()

    expect(await screen.findByRole('button', { name: 'Bỏ trang Đơn thuốc' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xem Đơn thuốc' })).toBeInTheDocument()
  })

  it('claims.docs.remove-cancel: "Hủy" after the remove control writes nothing, does not call onBeforeEdit and returns focus to the remove control', async () => {
    await seedPages()
    const onBeforeEdit = renderPages()

    const remove = await screen.findByRole('button', { name: 'Bỏ trang Đơn thuốc' })
    fireEvent.click(remove)
    const group = screen.getByRole('group', { name: 'Bỏ trang Đơn thuốc' })
    fireEvent.click(within(group).getByRole('button', { name: 'Hủy' }))

    expect(screen.queryByRole('group', { name: 'Bỏ trang Đơn thuốc' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Bỏ trang Đơn thuốc' })).toBe(document.activeElement)
    expect(onBeforeEdit).not.toHaveBeenCalled()
    expect(await db.documents.get('d-rx')).toMatchObject({ deleted: 0 })
    expect(await db.files.get('f-rx')).toMatchObject({ deleted: 0, bytes: 10 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('document-library.edit.category: changing a page category stores it and calls onBeforeEdit once', async () => {
    await seedPages()
    const onBeforeEdit = renderPages()

    const select = await screen.findByLabelText('Loại chứng từ của Đơn thuốc')
    fireEvent.change(select, { target: { value: 'other' } })

    await waitFor(async () => {
      expect(await db.documents.get('d-rx')).toMatchObject({ category: 'other', deleted: 0 })
    })
    expect(onBeforeEdit).toHaveBeenCalledTimes(1)
    expect(await db.documents.get('d-first')).toMatchObject({ category: 'other' })
  })
})

describe('document-ocr.queue: reading status of a page', () => {
  it('document-ocr.queue.failure: a page whose reading failed shows "Đọc không được" and a "Đọc lại" control', async () => {
    await db.claims.put(claimOf())
    await db.documents.put(docOf({ id: 'd-rx', ocrStatus: 'failed', fileIds: ['f-rx'] }))
    await db.files.put(fileOf('f-rx', 'd-rx'))
    renderPages()

    expect(await screen.findByText('Đọc không được')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đọc lại' })).toBeInTheDocument()
  })

  it('document-ocr.queue.failure, document-library.remove.confirm: on a read-only claim a failed page shows no "Đọc lại" control and no remove control', async () => {
    await db.claims.put(claimOf())
    await db.documents.put(docOf({ id: 'd-rx', ocrStatus: 'failed', fileIds: ['f-rx'] }))
    await db.files.put(fileOf('f-rx', 'd-rx'))
    render(<ClaimPages claimId={CLAIM_ID} readOnly allowCategory onBeforeEdit={vi.fn(async () => {})} />)

    expect(await screen.findByText('Đọc không được')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đọc lại' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Bỏ trang Đơn thuốc' })).toBeNull()
  })

  it('document-ocr.queue.retry: "Đọc lại" on a failed page sets it to pending and starts the reading queue', async () => {
    await db.claims.put(claimOf())
    await db.documents.put(docOf({ id: 'd-rx', ocrStatus: 'failed', fileIds: ['f-rx'] }))
    await db.files.put(fileOf('f-rx', 'd-rx'))
    const onBeforeEdit = renderPages()

    fireEvent.click(await screen.findByRole('button', { name: 'Đọc lại' }))

    await waitFor(async () => {
      expect(await db.documents.get('d-rx')).toMatchObject({ ocrStatus: 'pending' })
    })
    expect(onBeforeEdit).toHaveBeenCalledTimes(1)
    expect(startOcrQueue).toHaveBeenCalled()
  })
})

describe('document-library.view: opening the viewer from a page', () => {
  it('document-library.view.pages: tapping a page thumbnail opens the viewer on that page', async () => {
    await seedPages()
    renderPages()

    fireEvent.click(await screen.findByRole('button', { name: 'Xem Đơn thuốc' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: /Đơn thuốc/ })).toBeInTheDocument()
  })
})

describe('document-library.edit: low-resolution mark on a page and in the viewer', () => {
  it('document-library.edit.low-resolution-mark: a page stored as low resolution shows "Ảnh có thể mờ" on its card and in the viewer header', async () => {
    await db.claims.put(claimOf())
    await db.documents.bulkPut([
      docOf({ id: 'd-rx', category: 'prescription', fileIds: ['f-rx'], lowResolution: true }),
      docOf({ id: 'd-sharp', category: 'other', fileIds: ['f-sharp'], lowResolution: false }),
    ])
    await db.files.bulkPut([fileOf('f-rx', 'd-rx'), fileOf('f-sharp', 'd-sharp')])
    renderPages()

    const card = (await screen.findByRole('button', { name: 'Xem Đơn thuốc' })).closest('li') as HTMLElement
    expect(within(card).getByText('Ảnh có thể mờ')).toBeInTheDocument()
    const grid = screen.getByRole('button', { name: 'Xem Đơn thuốc' }).closest('ul') as HTMLElement
    expect(within(grid).getAllByText('Ảnh có thể mờ')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Xem Đơn thuốc' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Ảnh có thể mờ')).toBeInTheDocument()
  })

  it('document-library.edit.low-resolution-mark: a page not stored as low resolution shows no mark in its card or the viewer', async () => {
    await seedPages()
    renderPages()

    const card = (await screen.findByRole('button', { name: 'Xem Đơn thuốc' })).closest('li') as HTMLElement
    expect(within(card).queryByText('Ảnh có thể mờ')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Xem Đơn thuốc' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('Ảnh có thể mờ')).toBeNull()
  })
})
