import { test, expect, type BrowserContext, type Download, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  RECEIPT,
  attachReceipt,
  completeProfile,
  fillOutpatientTreatment,
  firstPageAsInvoice,
  onboard,
  openNewClaim,
  receiptVariant,
  settle,
  setInvoiceAmount,
  warmServiceWorker,
} from './helpers'

// Same viewport convention as claims.spec.ts: 360 px narrow, 1280 px wide.
const NARROW = { width: 360, height: 800 }
const WIDE = { width: 1280, height: 800 }
/** Fixed invoice amount of the submitted claim, shown as "750.000 đ" in the card name and the viewer. */
const INVOICE_AMOUNT = 750000
const INVOICE_TEXT = '750.000 đ'
/** Accessible name of the invoice thumbnail in the claim detail: "Xem Hóa đơn, 750.000 đ". */
const INVOICE_THUMB = /^Xem Hóa đơn/
/** Category label of the PDF (captured without a category, so "other"): the viewer title shows it. */
const PDF_TITLE = 'Khác'
const CLAIM_LINK = /Nguyễn Văn A · Ngoại trú/

interface Upload {
  name: string
  mimeType: string
  buffer: Buffer
}

interface StoredDocument {
  id: string
  claimId: string
  fileIds: string[]
  deleted: 0 | 1
}
interface StoredFile {
  id: string
  deleted: 0 | 1
  bytes: number
}
interface StoredOp {
  type: string
  entityId: string
}

/** A two-page PDF with neutral text (no invoice wording, so it is not classified as an invoice), made by Chromium's print engine. */
async function makeTwoPagePdf(context: BrowserContext): Promise<Buffer> {
  const scratch = await context.newPage()
  try {
    await scratch.setContent(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
      body { font-family: Arial, Helvetica, sans-serif; font-size: 24px; margin: 0; }
      .page { height: 1000px; padding: 40px; box-sizing: border-box; }
      .page + .page { page-break-before: always; }
    </style></head><body>
      <div class="page">Tài liệu kiểm thử, trang 1</div>
      <div class="page">Tài liệu kiểm thử, trang 2</div>
    </body></html>`)
    return await scratch.pdf({ format: 'A4', printBackground: false })
  } finally {
    await scratch.close()
  }
}

/** Opens the claim's new-claim flow with these files as its first pages, skips the reading and picks "Ngoại trú". */
async function startClaimWithPages(page: Page, files: Upload[]) {
  await openNewClaim(page)
  await page.locator('[data-testid="claim-pick"]').setInputFiles(files)
  await expect(page).toHaveURL(/#\/claims\/[^/]+\/edit$/)
  await page.getByRole('button', { name: 'Đọc chứng từ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Đọc chứng từ', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Bỏ qua, tự điền', exact: true }).click()
  await expect(page.locator('#claim-section-type')).toBeVisible()
  await page.getByRole('button', { name: 'Ngoại trú', exact: true }).click()
}

/** Builds both PDFs, saves them and confirms the mailto send, as the claim submission flow does. */
async function buildAndSend(page: Page) {
  await page.getByRole('button', { name: 'Dựng hai tệp PDF', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true })).toBeVisible({ timeout: 60_000 })
  const downloads: Download[] = []
  page.on('download', (download) => downloads.push(download))
  await page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true }).click()
  await expect.poll(() => downloads.length, { timeout: 15_000 }).toBe(2)
  await page.getByRole('button', { name: 'Mở email đã điền', exact: true }).click()
  await page.getByRole('button', { name: 'Tôi đã gửi email', exact: true }).click()
  await expect(page.getByText(/^Hồ sơ đã gửi\./)).toBeVisible()
}

/**
 * A submitted outpatient claim: an invoice photo (750.000 đ) and a two-page PDF as pages, both requirement sections
 * filled. The claim detail is open.
 */
async function sendClaimAndOpen(page: Page, context: BrowserContext) {
  await warmServiceWorker(page)
  await onboard(page)
  await completeProfile(page)
  const pdf = await makeTwoPagePdf(context)
  await startClaimWithPages(page, [
    { name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: readFileSync(RECEIPT) },
    { name: 'tai-lieu.pdf', mimeType: 'application/pdf', buffer: pdf },
  ])
  await fillOutpatientTreatment(page)
  await firstPageAsInvoice(page)
  await setInvoiceAmount(page, 1, INVOICE_AMOUNT)
  await expect(page.locator('[data-total]')).toHaveText(INVOICE_TEXT)
  await attachReceipt(page, 'Đơn thuốc hoặc sổ khám', 60)
  await attachReceipt(page, 'Bảng kê chi tiết', 120)
  await settle(page)
  await buildAndSend(page)
  await page.evaluate(() => {
    location.hash = '#/claims'
  })
  await page.getByRole('link', { name: CLAIM_LINK }).click()
  await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()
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

/** Rows of an IndexedDB store of the app, read in the page. */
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

/** Opens the viewer from the invoice thumbnail of the claim detail. */
async function openInvoiceViewer(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: INVOICE_THUMB }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('document-library.view: the claim viewer on a submitted claim', () => {
  test.setTimeout(300_000)

  test('document-library.view.submitted: the invoice thumbnail opens a dialog with the invoice image, its amount and "Trang 1 / 1"', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    const dialog = await openInvoiceViewer(page)

    await expect(dialog.getByRole('heading', { level: 2, name: 'Hóa đơn', exact: true })).toBeVisible()
    await expect(dialog.getByText(INVOICE_TEXT, { exact: true })).toBeVisible()
    await expect(dialog.locator('[aria-live="polite"]')).toContainText('Trang 1 / 1')
    const image = dialog.getByRole('img', { name: 'Trang 1', exact: true })
    await expect(image).toBeVisible()
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  })

  test('document-library.view.pages: "Trang sau" twice goes through page 1 and page 2 of the PDF, which is named after its category', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    const dialog = await openInvoiceViewer(page)
    const next = page.getByRole('button', { name: 'Trang sau', exact: true })
    const title = dialog.getByRole('heading', { level: 2 })

    await next.click()
    await expect(dialog.locator('[aria-live="polite"]')).toContainText('Trang 1 / 2')
    await expect(title).toHaveText(PDF_TITLE)
    await expect(dialog.getByRole('img', { name: 'Trang 1', exact: true })).toBeVisible()

    await next.click()
    await expect(dialog.locator('[aria-live="polite"]')).toContainText('Trang 2 / 2')
    await expect(title).toHaveText(PDF_TITLE)
    await expect(dialog.getByRole('img', { name: 'Trang 2', exact: true })).toBeVisible()
  })

  test('document-library.view.close: Escape closes the dialog and focus returns to the invoice thumbnail', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    const thumb = page.getByRole('button', { name: INVOICE_THUMB })
    await thumb.click()
    await expect(page.getByRole('dialog')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(thumb).toBeFocused()
  })

  test('document-library.view.offline: on a paid claim, offline, the invoice and the PDF pages are shown', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    await recordPaid(page)

    // Reload the paid claim's detail offline: the route is kept, the app shell comes from the service worker.
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()

    const dialog = await openInvoiceViewer(page)
    const invoice = dialog.getByRole('img', { name: 'Trang 1', exact: true })
    await expect(invoice).toBeVisible()
    expect(await invoice.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Trang sau', exact: true }).click()
    await page.getByRole('button', { name: 'Trang sau', exact: true }).click()
    await expect(dialog.locator('[aria-live="polite"]')).toContainText('Trang 2 / 2')
    await expect(dialog.getByRole('img', { name: 'Trang 2', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.querySelectorAll('img').length)).toBeGreaterThan(0)
  })

  test('document-library.view.layout.narrow: at 360 px the viewer fills the screen, and the image, close and paging controls are inside it without horizontal scroll', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    await page.setViewportSize(NARROW)
    const dialog = await openInvoiceViewer(page)

    const box = await boxOf(dialog)
    expect(box.width, 'dialog width').toBeGreaterThanOrEqual(NARROW.width - 1)
    expect(box.height, 'dialog height').toBeGreaterThanOrEqual(NARROW.height - 1)
    await expectInViewport(dialog.getByRole('img', { name: 'Trang 1', exact: true }), NARROW.width, NARROW.height)
    await expectInViewport(dialog.getByRole('button', { name: 'Đóng', exact: true }), NARROW.width, NARROW.height)
    await expectInViewport(dialog.getByRole('button', { name: 'Trang trước', exact: true }), NARROW.width, NARROW.height)
    await expectInViewport(dialog.getByRole('button', { name: 'Trang sau', exact: true }), NARROW.width, NARROW.height)
    await expectNoHorizontalScroll(page)
  })

  test('document-library.view.layout.wide: at 1280 px the viewer is a centred dialog no wider than 48rem over a dimmed page', async ({
    page,
    context,
  }) => {
    await sendClaimAndOpen(page, context)
    await page.setViewportSize(WIDE)
    const dialog = await openInvoiceViewer(page)

    const box = await boxOf(dialog)
    expect(box.width, 'dialog width (48rem = 768 px)').toBeLessThanOrEqual(768.5)
    const offset = Math.abs(box.x + box.width / 2 - WIDE.width / 2)
    expect(offset, `horizontal centre offset (dialog x=${box.x}, width=${box.width})`).toBeLessThanOrEqual(1)
    expect(await dialog.evaluate((el) => getComputedStyle(el, '::backdrop').backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    await expectNoHorizontalScroll(page)
  })
})

test.describe('document-library.remove: a page leaves a draft claim', () => {
  test.setTimeout(300_000)

  test('document-library.remove.confirm: removing one of three pages after confirmation leaves two, and the document and its file are deleted with their outbox ops', async ({
    page,
  }) => {
    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)
    // Three different images: documents are deduplicated by the hash of their pixels.
    const uploads: Upload[] = []
    for (const hue of [60, 120, 200]) {
      uploads.push({ name: `trang-${hue}.jpg`, mimeType: 'image/jpeg', buffer: await receiptVariant(page, hue) })
    }
    await startClaimWithPages(page, uploads)

    const cards = page.locator('#claim-section-pages li')
    await expect(cards).toHaveCount(3)
    const claimId = (await storedRows<StoredDocument>(page, 'documents'))[0]?.claimId
    expect(claimId).toBeTruthy()

    await page.getByRole('button', { name: /^Bỏ trang / }).first().click()
    const group = page.getByRole('group', { name: /^Bỏ trang / })
    await expect(group).toContainText('Xóa trang này khỏi hồ sơ?')
    await group.getByRole('button', { name: 'Xóa', exact: true }).click()
    await expect(cards).toHaveCount(2)

    const documents = await storedRows<StoredDocument>(page, 'documents')
    const removed = documents.filter((d) => d.deleted === 1)
    expect(removed).toHaveLength(1)
    expect(documents.filter((d) => d.deleted === 0)).toHaveLength(2)
    expect(removed[0].claimId).toBe(claimId)

    const fileId = removed[0].fileIds[0]
    const file = (await storedRows<StoredFile>(page, 'files')).find((f) => f.id === fileId)
    expect(file).toMatchObject({ deleted: 1, bytes: 0 })

    const ops = await storedRows<StoredOp>(page, 'outbox')
    expect(ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'document.delete', entityId: removed[0].id }),
        expect.objectContaining({ type: 'file.delete', entityId: fileId }),
      ]),
    )
  })
})
