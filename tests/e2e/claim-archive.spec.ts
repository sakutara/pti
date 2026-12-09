import { test, expect, type Locator, type Page } from '@playwright/test'
import {
  completeProfile,
  fillOutpatientUpToReview,
  noShot,
  onboard,
  warmServiceWorker,
} from './helpers'

// Same viewport convention as claims.spec.ts and claim-documents.spec.ts: 360 px narrow, 1280 px wide.
const NARROW = { width: 360, height: 800 }
const WIDE = { width: 1280, height: 800 }
const INVOICE_TEXT = '750.000 đ'
const CLAIM_LINK = /Nguyễn Văn A · Ngoại trú/
/** The claim of these tests holds three documents: the invoice photo and two requirement photos. */
const DOCUMENT_COUNT = 3

const ARCHIVE_OPENER = { name: 'Lưu trữ hồ sơ', exact: true } as const
const DELETE_OPENER = { name: 'Xóa hồ sơ', exact: true } as const

interface StoredClaim {
  id: string
  status: string
  deleted: 0 | 1
  archivedAt: number | null
  archivedDocuments: { category: string; docDate: string | null; amount: number | null }[]
  bundleFileIds: string[]
  lastSubmittedFileIds: string[]
}
interface StoredDocument {
  id: string
  claimId: string
  category: string
  docDate: string | null
  amount: number | null
  fileIds: string[]
  deleted: 0 | 1
}
interface StoredFile {
  id: string
  deleted: 0 | 1
  bytes: number
}
interface StoredEvent {
  id: string
  claimId: string
  deleted: 0 | 1
}
interface StoredOp {
  type: string
  entityId: string
}

/**
 * Rows of an IndexedDB store of the app, read in the page. Defined here (the same as in claim-documents.spec.ts), not
 * imported, because helpers.ts has no such export.
 */
async function storedRows<T>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(
    (store) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const request = db.transaction(store, 'readonly').objectStore(store).getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            resolve(request.result)
          }
        }
      }),
    store,
  ) as Promise<T[]>
}

/** The state the end actions can change: the claim, its documents, files, events and the outbox. */
async function snapshot(page: Page) {
  return {
    claims: await storedRows<StoredClaim>(page, 'claims'),
    documents: await storedRows<StoredDocument>(page, 'documents'),
    files: await storedRows<StoredFile>(page, 'files'),
    events: await storedRows<StoredEvent>(page, 'claimEvents'),
    outbox: await storedRows<StoredOp>(page, 'outbox'),
  }
}

/** Box of a locator, failing the test if it is not rendered. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no box')
  return box
}

/** A control is visible and entirely inside the viewport. */
async function expectInViewport(locator: Locator, width: number, height: number) {
  await expect(locator).toBeVisible()
  const box = await boxOf(locator)
  expect(box.x, 'left edge').toBeGreaterThanOrEqual(0)
  expect(box.y, 'top edge').toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(width)
  expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(height)
}

async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

/** Builds both PDFs, saves them and confirms the mailto send, as the claim submission flow does. */
async function buildAndSend(page: Page) {
  await page.getByRole('button', { name: 'Dựng hai tệp PDF', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true })).toBeVisible({ timeout: 60_000 })
  const downloads: unknown[] = []
  page.on('download', (download) => downloads.push(download))
  await page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true }).click()
  await expect.poll(() => downloads.length, { timeout: 15_000 }).toBe(2)
  await page.getByRole('button', { name: 'Mở email đã điền', exact: true }).click()
  await page.getByRole('button', { name: 'Tôi đã gửi email', exact: true }).click()
  await expect(page.getByText(/^Hồ sơ đã gửi\./)).toBeVisible()
}

/** Records "Được duyệt" and then "Đã chi trả" on the claim detail, so the claim is paid. */
async function recordPaid(page: Page) {
  const header = page.locator('header', { has: page.locator('#claim-detail-title') })
  await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Được duyệt' })
  await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
  await expect(header).toContainText('Được duyệt')
  await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Đã chi trả' })
  await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
  await expect(header).toContainText('Đã chi trả')
}

/**
 * A paid outpatient claim with three documents (an invoice of 750.000 đ and two requirement photos), submitted and
 * paid. The claim detail is open, at the 375 px mobile or the 1280 px desktop viewport of the project.
 */
async function paidClaimAndOpen(page: Page) {
  await warmServiceWorker(page)
  await onboard(page)
  await completeProfile(page)
  await fillOutpatientUpToReview(page, noShot)
  await buildAndSend(page)
  await page.evaluate(() => {
    location.hash = '#/claims'
  })
  await page.getByRole('link', { name: CLAIM_LINK }).click()
  await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()
  await recordPaid(page)
}

/** Files of the claim's documents and built PDFs, from the rows read before the action. */
function claimFileIds(claim: StoredClaim, documents: StoredDocument[]): string[] {
  const ids = [
    ...documents.flatMap((d) => d.fileIds),
    ...claim.bundleFileIds,
    ...claim.lastSubmittedFileIds,
  ]
  return [...new Set(ids)]
}

test.describe('claim-tracking.archive: archive a paid claim', () => {
  test.setTimeout(300_000)

  test('claim-tracking.archive.run: confirming "Lưu trữ" empties the bytes of the documents and built files, keeps the claim and its events, and marks the claim archived', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    const before = await snapshot(page)
    expect(before.claims).toHaveLength(1)
    const claim = before.claims[0]
    const docs = before.documents.filter((d) => d.claimId === claim.id)
    expect(docs).toHaveLength(DOCUMENT_COUNT)
    const fileIds = claimFileIds(claim, docs)
    expect(fileIds.length).toBeGreaterThan(0)
    const bytesBefore = before.files.filter((f) => fileIds.includes(f.id))
    expect(bytesBefore.every((f) => f.bytes > 0)).toBe(true)

    await page.getByRole('button', ARCHIVE_OPENER).click()
    const group = page.getByRole('group', ARCHIVE_OPENER)
    await group.getByRole('button', { name: 'Lưu trữ', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeFocused()
    await expect(page.getByText(/^Đã lưu trữ ngày /)).toBeVisible()

    const after = await snapshot(page)
    const archived = after.claims[0]
    expect(archived.archivedAt).not.toBeNull()
    expect(archived.status).toBe(claim.status)
    expect(archived.bundleFileIds).toEqual([])
    expect(archived.lastSubmittedFileIds).toEqual([])
    expect(archived.archivedDocuments).toHaveLength(DOCUMENT_COUNT)

    // Documents stay as tombstones with deleted 1, and each of their files too, with no bytes left.
    const afterDocs = after.documents.filter((d) => d.claimId === claim.id)
    expect(afterDocs).toHaveLength(DOCUMENT_COUNT)
    expect(afterDocs.every((d) => d.deleted === 1)).toBe(true)
    const afterFiles = after.files.filter((f) => fileIds.includes(f.id))
    expect(afterFiles).toHaveLength(fileIds.length)
    for (const file of afterFiles) expect(file, `file ${file.id}`).toMatchObject({ deleted: 1, bytes: 0 })

    // All claim events are kept as they were.
    expect(after.events).toEqual(before.events)

    expect(after.outbox).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'claim.upsert', entityId: claim.id }),
        ...docs.map((d) => expect.objectContaining({ type: 'document.delete', entityId: d.id })),
      ]),
    )
  })

  test('claim-tracking.archive.detail: the archived claim shows its date, lists the invoice without thumbnails and offers no archive action', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    await page.getByRole('button', ARCHIVE_OPENER).click()
    await page.getByRole('group', ARCHIVE_OPENER).getByRole('button', { name: 'Lưu trữ', exact: true }).click()
    await expect(page.getByText(/^Đã lưu trữ ngày \d{2}\/\d{2}\/\d{4}$/)).toBeVisible()

    const docs = page.locator('section[aria-labelledby="claim-docs-title"]')
    await expect(docs.getByRole('heading', { name: 'Chứng từ (đã xóa ảnh khi lưu trữ)', exact: true })).toBeVisible()
    // The invoice line: "Hóa đơn · 750.000 đ", with the date first when the invoice has one.
    await expect(docs.locator('li', { hasText: INVOICE_TEXT })).toHaveText(/^Hóa đơn( · \d{2}\/\d{2}\/\d{4})? · 750\.000 đ$/)
    await expect(docs.locator('li')).toHaveCount(DOCUMENT_COUNT)
    expect(await docs.locator('img').count()).toBe(0)
    await expect(page.getByRole('button', { name: /^Xem / })).toHaveCount(0)

    await expect(page.getByRole('button', ARCHIVE_OPENER)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sửa và nộp lại', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', DELETE_OPENER)).toBeVisible()
  })

  test('claim-tracking.archive.cancel: "Hủy" on the archive confirmation writes nothing and returns focus to "Lưu trữ hồ sơ"', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    const before = await snapshot(page)

    await page.getByRole('button', ARCHIVE_OPENER).click()
    const group = page.getByRole('group', ARCHIVE_OPENER)
    await expect(group).toBeVisible()
    await group.getByRole('button', { name: 'Hủy', exact: true }).click()

    await expect(page.getByRole('group', ARCHIVE_OPENER)).toHaveCount(0)
    await expect(page.getByRole('button', ARCHIVE_OPENER)).toBeFocused()
    expect(await snapshot(page)).toEqual(before)
  })

  test('claim-tracking.archive.layout.narrow: at 360 px the archive confirmation, its text and both buttons are inside the viewport without horizontal scroll', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    await page.setViewportSize(NARROW)
    await page.getByRole('button', ARCHIVE_OPENER).click()
    const group = page.getByRole('group', ARCHIVE_OPENER)

    await expectInViewport(group.getByText(/^Xóa 3 chứng từ và tệp đã dựng/), NARROW.width, NARROW.height)
    await expectInViewport(group.getByRole('button', { name: 'Lưu trữ', exact: true }), NARROW.width, NARROW.height)
    await expectInViewport(group.getByRole('button', { name: 'Hủy', exact: true }), NARROW.width, NARROW.height)
    await expectNoHorizontalScroll(page)
  })

  test('claim-tracking.archive.layout.wide: at 1280 px the end actions and the archive confirmation sit in the detail pane, to the right of the claim list', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    await page.setViewportSize(WIDE)
    // A paid claim leaves the "Đang hoạt động" chip (ui.md W1c); the detail stays open, so pick "Đã xong" for the list.
    await page.getByRole('button', { name: 'Đã xong', exact: true }).click()
    const list = page.getByRole('link', { name: CLAIM_LINK })
    await expect(list).toBeVisible()
    await page.getByRole('button', ARCHIVE_OPENER).click()
    const group = page.getByRole('group', ARCHIVE_OPENER)

    await expectInViewport(group, WIDE.width, WIDE.height)
    await expectInViewport(group.getByRole('button', { name: 'Lưu trữ', exact: true }), WIDE.width, WIDE.height)
    await expectInViewport(group.getByRole('button', { name: 'Hủy', exact: true }), WIDE.width, WIDE.height)
    const listBox = await boxOf(list)
    const groupBox = await boxOf(group)
    expect(listBox.x + listBox.width, 'list pane right edge').toBeLessThanOrEqual(groupBox.x)
    await expectNoHorizontalScroll(page)
  })
})

test.describe('claim-tracking.delete-completed: delete a paid claim', () => {
  test.setTimeout(300_000)

  test('claim-tracking.delete-completed.run: confirming "Xóa hẳn" deletes the claim, its events and documents, empties their files and returns to the claim list', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    const before = await snapshot(page)
    expect(before.claims).toHaveLength(1)
    const claim = before.claims[0]
    const docs = before.documents.filter((d) => d.claimId === claim.id)
    expect(docs).toHaveLength(DOCUMENT_COUNT)
    const events = before.events.filter((e) => e.claimId === claim.id)
    expect(events).toHaveLength(4)
    const fileIds = claimFileIds(claim, docs)
    expect(before.files.filter((f) => fileIds.includes(f.id)).every((f) => f.bytes > 0)).toBe(true)

    await page.getByRole('button', DELETE_OPENER).click()
    const group = page.getByRole('group', DELETE_OPENER)
    await expect(group.getByText(/^Xóa hẳn hồ sơ này, dòng thời gian và 3 chứng từ/)).toBeVisible()
    await group.getByRole('button', { name: 'Xóa hẳn', exact: true }).click()
    await expect(page).toHaveURL(/#\/claims$/)
    await expect(page.getByRole('link', { name: CLAIM_LINK })).toHaveCount(0)

    const after = await snapshot(page)
    expect(after.claims[0]).toMatchObject({ id: claim.id, deleted: 1 })
    const afterEvents = after.events.filter((e) => e.claimId === claim.id)
    expect(afterEvents).toHaveLength(events.length)
    expect(afterEvents.every((e) => e.deleted === 1)).toBe(true)
    const afterDocs = after.documents.filter((d) => d.claimId === claim.id)
    expect(afterDocs).toHaveLength(DOCUMENT_COUNT)
    expect(afterDocs.every((d) => d.deleted === 1)).toBe(true)
    const afterFiles = after.files.filter((f) => fileIds.includes(f.id))
    expect(afterFiles).toHaveLength(fileIds.length)
    for (const file of afterFiles) expect(file, `file ${file.id}`).toMatchObject({ deleted: 1, bytes: 0 })

    expect(after.outbox).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'claim.delete', entityId: claim.id }),
        ...events.map((e) => expect.objectContaining({ type: 'claimEvent.delete', entityId: e.id })),
        ...docs.map((d) => expect.objectContaining({ type: 'document.delete', entityId: d.id })),
      ]),
    )
  })

  test('claim-tracking.delete-completed.cancel: "Hủy" on the delete confirmation writes nothing and returns focus to "Xóa hồ sơ"', async ({
    page,
  }) => {
    await paidClaimAndOpen(page)
    const before = await snapshot(page)

    await page.getByRole('button', DELETE_OPENER).click()
    const group = page.getByRole('group', DELETE_OPENER)
    await expect(group).toBeVisible()
    await group.getByRole('button', { name: 'Hủy', exact: true }).click()

    await expect(page.getByRole('group', DELETE_OPENER)).toHaveCount(0)
    await expect(page.getByRole('button', DELETE_OPENER)).toBeFocused()
    expect(await snapshot(page)).toEqual(before)
  })
})
