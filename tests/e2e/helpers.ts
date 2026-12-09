import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const RECEIPT = fileURLToPath(new URL('../fixtures/receipt.jpg', import.meta.url))
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/** Records every http(s) request that leaves the local origin. */
export function trackExternalRequests(page: Page): string[] {
  const external: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !LOCAL_HOSTS.has(url.hostname)) {
      external.push(req.url())
    }
  })
  return external
}

/** Online first visit, then wait until the service worker controls the page. */
export async function warmServiceWorker(page: Page) {
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
}

/** Completes onboarding with the fixed holder and closes the install hint when it appears. */
export async function onboard(page: Page) {
  await page.getByLabel('Họ và tên', { exact: true }).fill('Nguyễn Văn A')
  await page.getByLabel('Ngày sinh', { exact: true }).fill('1990-05-01')
  await page.getByLabel('Hạng bảo hiểm', { exact: true }).selectOption('2')
  await page.getByRole('button', { name: 'Bắt đầu sử dụng', exact: true }).click()

  const close = page.getByRole('button', { name: 'Đóng', exact: true })
  const home = page.getByRole('heading', { name: 'Nguyễn Văn A', exact: true })
  await expect(close.or(home)).toBeVisible()
  if (await close.isVisible()) await close.click()
  await expect(home).toBeVisible()
}

/** Holder profile and claim bank account: the review step lists these as missing until they are filled. Fake data only. */
export async function completeProfile(page: Page) {
  await page.getByRole('link', { name: 'Tài khoản', exact: true }).click()
  await page.getByRole('link', { name: /Nguyễn Văn A/ }).click()
  await page.getByLabel('Tên công ty (bên mua bảo hiểm)', { exact: true }).fill('Công ty Mẫu')
  await page.getByLabel('Số hợp đồng/GCN', { exact: true }).fill('HD-001')
  await page.getByLabel('Điện thoại', { exact: true }).fill('0900000000')
  await page.getByLabel('Email', { exact: true }).fill('nguyen.a@example.com')
  await page.getByLabel('Mã nhân viên', { exact: true }).fill('NV-001')
  await page.getByLabel('Chức danh', { exact: true }).fill('Kỹ sư')
  // The payout account lives on the employee page only, picked from the bank list.
  const bank = page.getByLabel('Ngân hàng', { exact: true })
  await bank.click()
  await bank.fill('vietcom')
  await page.getByRole('option', { name: /Vietcombank \(VCB\)/ }).click()
  await page.getByLabel('Tên chủ tài khoản', { exact: true }).fill('NGUYEN VAN A')
  await page.getByLabel('Số tài khoản', { exact: true }).fill('000111222333')
  await page.getByRole('button', { name: 'Lưu', exact: true }).click()
  // Saving returns to the account page; wait for that before going on.
  await expect(page).toHaveURL(/#\/account$/)
}

/**
 * A copy of receipt.jpg with a coloured band, drawn and exported by the page's canvas. Documents are deduplicated by
 * the hash of the re-encoded image, so each document needs different pixels, not different trailing bytes.
 */
export async function receiptVariant(page: Page, hue: number): Promise<Buffer> {
  const base64 = readFileSync(RECEIPT).toString('base64')
  const dataUrl = await page.evaluate(
    async ({ base64, hue }) => {
      const img = new Image()
      img.src = `data:image/jpeg;base64,${base64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no 2d context')
      ctx.drawImage(img, 0, 0)
      ctx.fillStyle = `hsl(${hue} 90% 50%)`
      ctx.fillRect(0, 0, canvas.width, Math.round(canvas.height / 8))
      return canvas.toDataURL('image/jpeg', 0.9)
    },
    { base64, hue },
  )
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

/** Attaches a receipt variant to the requirement section with this title; the row shows its remove control once stored. */
export async function attachReceipt(page: Page, title: string, hue: number) {
  const buffer = await receiptVariant(page, hue)
  await page
    .locator(`section[aria-label="${title}"] input[type="file"]:not([capture])`)
    .first()
    .setInputFiles({ name: `${title}.jpg`, mimeType: 'image/jpeg', buffer })
  await expect(page.locator(`section[aria-label="${title}"]`).getByRole('button', { name: /^Gỡ / })).toHaveCount(1, {
    timeout: 30_000,
  })
}

/** Waits past the autosave of the check step (500 ms after the last change), so the change is stored before a navigation. */
export async function settle(page: Page) {
  await page.waitForTimeout(700)
}

/** Opens the claim list and starts a new claim from its "Tạo hồ sơ" button; the holder is picked on the capture step. */
export async function openNewClaim(page: Page) {
  await page.goto('./#/claims')
  await page.getByRole('button', { name: 'Tạo hồ sơ', exact: true }).click()
  await expect(page).toHaveURL(/#\/claims\/new$/)
  await page.getByRole('button', { name: /Nguyễn Văn A/ }).click()
}

/**
 * Adds the receipt photo as the first page through the pick input. That page creates the draft, and the route moves
 * to the claim's edit page.
 */
export async function captureReceipt(page: Page) {
  await page.locator('[data-testid="claim-pick"]').setInputFiles(RECEIPT)
  await expect(page).toHaveURL(/#\/claims\/[^/]+\/edit$/)
}

/** Adds a file as the first page of a new claim (the pick input of the capture step); the route moves to the edit page. */
export async function captureFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.locator('[data-testid="claim-pick"]').setInputFiles(file)
  await expect(page).toHaveURL(/#\/claims\/[^/]+\/edit$/)
}

/** Adds files as invoices on the check step, through the multi-file pick input of the invoices section. */
export async function addInvoices(page: Page, files: Parameters<Locator['setInputFiles']>[0]) {
  await page.locator('section[aria-labelledby="claim-step-invoices"] input[type="file"][multiple]').setInputFiles(files)
}

export const noShot = async (_name: string) => {}

/**
 * Starts a claim from the list: captures the receipt, skips the reading (the OCR model is not downloaded in e2e) and
 * picks the claim type on the check step.
 */
export async function startClaim(page: Page, type: string, shoot: (name: string) => Promise<void> = noShot) {
  await openNewClaim(page)
  await shoot('wizard-capture')
  await captureReceipt(page)
  await shoot('wizard-captured')
  await page.getByRole('button', { name: 'Đọc chứng từ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Đọc chứng từ', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Bỏ qua, tự điền', exact: true }).click()
  await expect(page.locator('#claim-section-type')).toBeVisible()
  await shoot('wizard-type')
  await page.getByRole('button', { name: type, exact: true }).click()
}

/** Reason, date, facility and diagnosis of an outpatient claim, on the check step. */
export async function fillOutpatientTreatment(page: Page) {
  await page.getByLabel('Lý do (ngắn gọn)', { exact: true }).fill('Đau họng')
  await page.getByLabel('Ngày khám', { exact: true }).fill('2026-11-20')
  await page.getByLabel('Cơ sở y tế', { exact: true }).fill('Bệnh viện Mẫu')
  await page.getByLabel('Chẩn đoán', { exact: true }).fill('Viêm họng cấp')
}

/** Makes the first captured page an invoice: its category select is set to "Hóa đơn", which adds an amount row for it. */
export async function firstPageAsInvoice(page: Page) {
  await page.locator('#claim-section-pages select').first().selectOption({ label: 'Hóa đơn' })
  await expect(page.getByLabel('Số tiền hóa đơn 1', { exact: true })).toBeVisible()
}

/** Types the amount of invoice n and confirms it (Tab): a typed amount is confirmed by the user. */
export async function setInvoiceAmount(page: Page, n: number, amount: number) {
  const field = page.getByLabel(`Số tiền hóa đơn ${n}`, { exact: true })
  await field.fill(String(amount))
  await field.press('Tab')
}

/** Outpatient treatment, one invoice and two documents, on the check step, saved and ready for the review. */
export async function fillOutpatientUpToReview(page: Page, shoot: (name: string) => Promise<void>) {
  await startClaim(page, 'Ngoại trú', shoot)
  await fillOutpatientTreatment(page)
  await shoot('wizard-treatment')

  // Invoice: the captured receipt becomes the invoice, its amount typed and confirmed.
  await firstPageAsInvoice(page)
  await setInvoiceAmount(page, 1, 750000)
  await expect(page.locator('[data-total]')).toHaveText('750.000 đ')
  await expect(page.getByText('Cần xác nhận', { exact: true })).toHaveCount(0)
  await shoot('wizard-invoices')

  // Documents: each required section gets a receipt photo.
  await attachReceipt(page, 'Đơn thuốc hoặc sổ khám', 60)
  await attachReceipt(page, 'Bảng kê chi tiết', 120)
  await settle(page)
  await shoot('wizard-documents')
}
