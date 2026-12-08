import { test, expect, type Download, type Locator, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  attachReceipt,
  completeProfile,
  fillOutpatientTreatment,
  fillOutpatientUpToReview,
  firstPageAsInvoice,
  noShot,
  onboard,
  settle,
  setInvoiceAmount,
  startClaim,
  trackExternalRequests,
  warmServiceWorker,
} from './helpers'

/** Set PTI_SHOT_DIR to save full-page screenshots of each step; unset in normal runs. */
const SHOT_DIR = process.env.PTI_SHOT_DIR

const NARROW = { width: 360, height: 800 }
const WIDE = { width: 1280, height: 800 }

/** Fails when the page is wider than the viewport: the layout must not scroll sideways. */
async function expectNoHorizontalScroll(page: Page) {
  const { overflow, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const wide = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.getBoundingClientRect().right > width + 1)
      .slice(0, 6)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} "${el.textContent?.trim().slice(0, 30)}"`)
    return { overflow: document.documentElement.scrollWidth - width, culprits: wide }
  })
  expect(overflow, `horizontal overflow in px; wider than the viewport: ${culprits.join(' | ')}`).toBeLessThanOrEqual(0)
}

/** Checks the layout does not scroll sideways and, when PTI_SHOT_DIR is set, saves a full-page screenshot. */
async function probe(page: Page, viewport: string, name: string) {
  await expectNoHorizontalScroll(page)
  if (SHOT_DIR) await page.screenshot({ path: join(SHOT_DIR, `${viewport}-${name}.png`), fullPage: true })
}

/** Reads a downloaded PDF: the bytes must start with %PDF and pdf-lib must load them. */
async function readPdf(download: Download): Promise<{ name: string; pages: number; bytes: number }> {
  const path = await download.path()
  expect(path).not.toBeNull()
  const bytes = readFileSync(path!)
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  const doc = await PDFDocument.load(bytes)
  return { name: download.suggestedFilename(), pages: doc.getPageCount(), bytes: bytes.byteLength }
}

/**
 * An oversize photo (6000 x 4000 px, generated in the page) attached through the file input's DataTransfer. Intake
 * downscales it with the canvas encoder before it is stored, so the attachments are built from the smaller copy.
 */
async function attachOversizePhoto(page: Page, title: string) {
  await page.locator(`section[aria-label="${title}"] input[type="file"]:not([capture])`).first().evaluate(async (input) => {
    const canvas = document.createElement('canvas')
    canvas.width = 6000
    canvas.height = 4000
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no 2d context')
    const gradient = ctx.createLinearGradient(0, 0, 6000, 4000)
    gradient.addColorStop(0, '#2b6cb0')
    gradient.addColorStop(1, '#f6ad55')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 6000, 4000)
    ctx.fillStyle = '#1a202c'
    for (let y = 200; y < 4000; y += 320) ctx.fillRect(300, y, 5400, 18)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
    )
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'oversize.png', { type: 'image/png' }))
    const fileInput = input as HTMLInputElement
    fileInput.files = transfer.files
    fileInput.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(page.locator(`section[aria-label="${title}"]`).getByRole('button', { name: /^Gỡ / })).toHaveCount(1, {
    timeout: 60_000,
  })
}

/**
 * Random-pixel photos (2400 x 1800 px) attached as invoices through the file input's DataTransfer. Noise keeps the JPEG
 * large, so the stored originals stay above the attachment limit.
 */
async function attachNoisyPhotos(page: Page, count: number) {
  await page
    .locator('section[aria-labelledby="claim-step-invoices"] input[type="file"][multiple]')
    .evaluate(async (input, count) => {
      const transfer = new DataTransfer()
      for (let n = 1; n <= count; n++) {
        const canvas = document.createElement('canvas')
        canvas.width = 2400
        canvas.height = 1800
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('no 2d context')
        const image = ctx.createImageData(2400, 1800)
        for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.random() * 256
        ctx.putImageData(image, 0, 0)
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.95),
        )
        transfer.items.add(new File([blob], `noise-${n}.jpg`, { type: 'image/jpeg' }))
      }
      const fileInput = input as HTMLInputElement
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
    }, count)
  await expect(page.getByLabel(`Số tiền hóa đơn ${count}`, { exact: true })).toBeVisible({ timeout: 120_000 })
}

/** Bytes of the stored photos (not PDFs) in the app's IndexedDB, read in the page. */
async function storedPhotoBytes(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const request = db.transaction('files', 'readonly').objectStore('files').getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            const files = request.result as Array<{ mime: string; deleted: number; bytes: number }>
            resolve(files.filter((f) => f.mime !== 'application/pdf' && f.deleted === 0).reduce((sum, f) => sum + f.bytes, 0))
          }
        }
      }),
  )
}

/** Builds the two PDFs, saves both (checking names and that they parse) and confirms the mailto send. */
async function buildAndSendByMailto(
  page: Page,
  shoot: (name: string) => Promise<void>,
  offline: boolean,
): Promise<{ form: { name: string; pages: number; bytes: number }; attachments: { name: string; pages: number; bytes: number } }> {
  await page.getByRole('button', { name: 'Dựng hai tệp PDF', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true })).toBeVisible({ timeout: 60_000 })
  await shoot('review-built')

  const downloads: Download[] = []
  page.on('download', (download) => downloads.push(download))
  await page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true }).click()
  await expect.poll(() => downloads.length, { timeout: 15_000 }).toBe(2)
  const [form, attachments] = [await readPdf(downloads[0]), await readPdf(downloads[1])]
  expect(form.name).toMatch(/^GYC .+\.pdf$/)
  expect(form.pages).toBeGreaterThanOrEqual(1)
  expect(attachments.name).toMatch(/\.pdf$/)
  expect(attachments.pages).toBeGreaterThanOrEqual(2)

  await page.getByRole('button', { name: 'Mở email đã điền', exact: true }).click()
  await page.getByRole('button', { name: 'Tôi đã gửi email', exact: true }).click()
  // The claim is locked as sent; the sync badge counts the queued offline writes.
  await expect(page.getByText(/^Hồ sơ đã gửi\./)).toBeVisible()
  if (offline) await expect(page.getByRole('status', { name: 'Trạng thái đồng bộ' })).toContainText('đang chờ')
  return { form, attachments }
}

test.describe('claims.wizard: outpatient claim offline', () => {
  test.setTimeout(180_000)

  test('claims.wizard.create-draft: an outpatient claim is built, its PDFs are saved and sent by mailto offline', async ({
    page,
    context,
  }) => {
    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)
    const external = trackExternalRequests(page)
    await context.setOffline(true)
    await page.reload()

    await fillOutpatientUpToReview(page, noShot)
    await buildAndSendByMailto(page, noShot, true)

    await page.evaluate(() => {
      location.hash = '#/claims'
    })
    await expect(page.getByRole('link', { name: /Nguyễn Văn A · Ngoại trú/ })).toContainText('Đã gửi')
    expect(external).toEqual([])
  })

  test('claim-submission.attachments.offline: an oversize photo is encoded in the page and the attachments still parse offline', async ({
    page,
    context,
  }) => {
    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)
    const external = trackExternalRequests(page)
    await context.setOffline(true)
    await page.reload()

    await startClaim(page, 'Ngoại trú')
    await fillOutpatientTreatment(page)
    await firstPageAsInvoice(page)
    await setInvoiceAmount(page, 1, 750000)

    await attachOversizePhoto(page, 'Đơn thuốc hoặc sổ khám')
    await attachReceipt(page, 'Bảng kê chi tiết', 120)
    await settle(page)

    await buildAndSendByMailto(page, noShot, true)
    expect(external).toEqual([])
  })

  test('claim-submission.attachments.ladder: photos above 15 MB are re-encoded in the page and the PDF is at most 15 MB', async ({
    page,
    context,
  }) => {
    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)
    const external = trackExternalRequests(page)
    await context.setOffline(true)
    await page.reload()

    await startClaim(page, 'Ngoại trú')
    await fillOutpatientTreatment(page)

    // Six noisy 2400 x 1800 photos (about 2.9 MB each stored): random pixels keep their JPEG large, so the originals pass 15 MB.
    await attachNoisyPhotos(page, 6)
    for (let n = 1; n <= 6; n++) {
      await setInvoiceAmount(page, n, 100000 * n)
    }
    // Stored photos total: the ladder only runs when the originals alone exceed the limit.
    expect(await storedPhotoBytes(page)).toBeGreaterThan(15_000_000)
    await attachReceipt(page, 'Đơn thuốc hoặc sổ khám', 60)
    await attachReceipt(page, 'Bảng kê chi tiết', 120)
    await settle(page)

    const { attachments } = await buildAndSendByMailto(page, noShot, true)
    expect(attachments.bytes).toBeLessThanOrEqual(15_000_000)
    expect(attachments.pages).toBeGreaterThanOrEqual(8)
    expect(external).toEqual([])
  })
})

for (const [viewport, size] of [
  ['narrow', NARROW],
  ['wide', WIDE],
] as const) {
  test.describe(`claims.wizard.layout.${viewport}: the wizard, send step, list and detail at ${size.width} px`, () => {
    test.use({ viewport: size })
    test.setTimeout(180_000)

    test(`claims.wizard.layout.${viewport}, claim-submission.layout.${viewport}, claim-tracking.layout.${viewport}: each step, the send step, the list and the detail have no horizontal scroll`, async ({
      page,
    }) => {
      await warmServiceWorker(page)
      await onboard(page)
      await completeProfile(page)

      const shoot = (name: string) => probe(page, viewport, name)
      await fillOutpatientUpToReview(page, shoot)
      await buildAndSendByMailto(page, shoot, false)

      await page.evaluate(() => {
        location.hash = '#/claims'
      })
      await expect(page.getByRole('link', { name: /Nguyễn Văn A · Ngoại trú/ })).toBeVisible()
      await shoot('list')
      await page.getByRole('link', { name: /Nguyễn Văn A · Ngoại trú/ }).click()
      await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()
      await shoot('detail')
    })
  })
}

test.describe('claim-submission.originals: an inpatient claim reaches the originals step', () => {
  test.setTimeout(180_000)

  test('claim-submission.originals.confirm: an inpatient claim is sent and the originals are recorded on its detail', async ({
    page,
  }) => {
    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)

    await startClaim(page, 'Nội trú')
    await page.getByLabel('Lý do (ngắn gọn)', { exact: true }).fill('Viêm ruột thừa')
    await page.getByLabel('Ngày nhập viện', { exact: true }).fill('2026-11-20')
    await page.getByLabel('Ngày ra viện', { exact: true }).fill('2026-11-22')
    await page.getByLabel('Cơ sở y tế', { exact: true }).fill('Bệnh viện Mẫu')
    await page.getByLabel('Chẩn đoán', { exact: true }).fill('Viêm ruột thừa cấp')
    await firstPageAsInvoice(page)
    await setInvoiceAmount(page, 1, 12000000)

    await attachReceipt(page, 'Bảng kê chi tiết viện phí', 120)
    await attachReceipt(page, 'Giấy ra viện', 200)
    await settle(page)

    await buildAndSendByMailto(page, noShot, false)
    await page.evaluate(() => {
      location.hash = '#/claims'
    })
    await page.getByRole('link', { name: /Nguyễn Văn A · Nội trú/ }).click()
    await expect(page.getByRole('heading', { name: 'Nộp bản gốc' })).toBeVisible()
    await expect(page.getByText(/Tầng 2, Tòa nhà Thủy Lợi 4/)).toBeVisible()
    await page.getByRole('button', { name: 'Đã nộp bản gốc hôm nay', exact: true }).click()
    await expect(page.getByText(/Đã ghi nhận ngày nộp bản gốc/)).toBeVisible()
  })
})

/** Sends an outpatient claim by mailto and opens its detail from the list (the claim is then "Đã gửi"). */
async function sendOutpatientAndOpen(page: Page, shoot: (name: string) => Promise<void>) {
  await warmServiceWorker(page)
  await onboard(page)
  await completeProfile(page)
  await fillOutpatientUpToReview(page, shoot)
  await buildAndSendByMailto(page, shoot, false)
  await page.evaluate(() => {
    location.hash = '#/claims'
  })
  await page.getByRole('link', { name: /Nguyễn Văn A · Ngoại trú/ }).click()
  await expect(page.getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()
}

/** Records "Từ chối" with a reason from the outcome form, then waits for the "Sửa kết quả" action to appear. */
async function recordRejectedByMistake(page: Page) {
  await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Từ chối' })
  await page.getByLabel('Lý do', { exact: true }).fill('Ghi nhầm')
  await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sửa kết quả', exact: true })).toBeVisible()
}

/** A touch target is visible and at least 44 px high. */
async function expectTouchTarget(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box?.height ?? 0, 'height in px').toBeGreaterThanOrEqual(44)
}

test.describe('claim-tracking.correct: a wrongly recorded outcome is corrected', () => {
  test.setTimeout(180_000)

  test('claim-tracking.correct.rejected-to-approved: Từ chối is undone with Sửa kết quả, then recorded as approved; the timeline has no Từ chối', async ({
    page,
  }) => {
    await sendOutpatientAndOpen(page, noShot)
    await recordRejectedByMistake(page)

    await page.getByRole('button', { name: 'Sửa kết quả', exact: true }).click()
    const confirm = page.getByRole('group', { name: 'Sửa kết quả', exact: true })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Hoàn tác', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Sửa kết quả', exact: true })).toHaveCount(0)
    await expect(page.locator('#outcome-status')).toBeFocused()

    await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Được duyệt' })
    await page.getByLabel('Số tiền được duyệt', { exact: true }).fill('750000')
    await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()

    const header = page.locator('header', { has: page.locator('#claim-detail-title') })
    await expect(header).toContainText('Được duyệt')
    await expect(page.getByText('Ghi nhầm', { exact: true })).toHaveCount(0)
    const timeline = page.getByRole('list', { name: 'Lịch sử', exact: true })
    await expect(timeline).toContainText('Đã gửi')
    await expect(timeline).toContainText('Được duyệt')
    await expect(timeline).not.toContainText('Từ chối')
  })

  for (const [viewport, size] of [
    ['narrow', NARROW],
    ['wide', WIDE],
  ] as const) {
    test(`claim-tracking.correct.layout.${viewport}: at ${size.width} px the undo actions and both confirm buttons are visible, at least 44 px high, with no horizontal scroll`, async ({
      page,
    }) => {
      await page.setViewportSize(size)
      const shoot = (name: string) => probe(page, viewport, name)
      await sendOutpatientAndOpen(page, shoot)
      await recordRejectedByMistake(page)

      await expectTouchTarget(page.getByRole('button', { name: 'Sửa và nộp lại', exact: true }))
      await expectTouchTarget(page.getByRole('button', { name: 'Sửa kết quả', exact: true }))
      await page.getByRole('button', { name: 'Sửa kết quả', exact: true }).click()
      const confirm = page.getByRole('group', { name: 'Sửa kết quả', exact: true })
      await expect(confirm).toBeVisible()
      await expectTouchTarget(confirm.getByRole('button', { name: 'Hoàn tác', exact: true }))
      await expectTouchTarget(confirm.getByRole('button', { name: 'Hủy', exact: true }))
      await shoot('undo-confirm')
      if (viewport === 'wide') {
        await page.getByRole('button', { name: 'Bị từ chối', exact: true }).click()
        await expect(page.getByRole('link', { name: /Nguyễn Văn A · Ngoại trú/ })).toBeVisible()
      }
    })
  }
})

const REQUEST = 'Bổ sung mã chẩn đoán đúng'
const SUPPLEMENT = 'Mã chẩn đoán đúng là J02.9'
const REASON = 'Thiếu chỉ định xét nghiệm'
const EXPLANATION = 'Đã bổ sung chỉ định'

interface StoredClaim {
  id: string
  status: string
  submittedAt: number | null
  rejectionReason: string | null
  supplementText: string | null
  bundleFileIds: string[]
}
interface StoredEvent {
  at: number
  status: string
  note: string
}

/** Every row of one store of the app's IndexedDB, read in the page. */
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

/** The only claim of the test. */
async function storedClaim(page: Page): Promise<StoredClaim> {
  const claims = await storedRows<StoredClaim>(page, 'claims')
  expect(claims).toHaveLength(1)
  return claims[0]
}

/** The claim's events, oldest first. */
async function storedEvents(page: Page): Promise<StoredEvent[]> {
  return (await storedRows<StoredEvent>(page, 'claimEvents')).sort((a, b) => a.at - b.at)
}

/** Records the outcome "Cần bổ sung" with a request note on a sent claim's detail. */
async function recordNeedInfo(page: Page) {
  await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Cần bổ sung' })
  await page.getByLabel('Nội dung PTI yêu cầu bổ sung (không bắt buộc)', { exact: true }).fill(REQUEST)
  await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Bổ sung chứng từ và gửi lại', exact: true })).toBeVisible()
}

/** A sent claim recorded as need_info, opened in the wizard at the check step. */
async function openSupplement(page: Page) {
  await sendOutpatientAndOpen(page, noShot)
  await recordNeedInfo(page)
  await page.getByRole('link', { name: 'Bổ sung chứng từ và gửi lại', exact: true }).click()
  await expect(supplementField(page)).toBeVisible()
}

/** A sent claim recorded as rejected with REASON, on its detail. */
async function sendAndReject(page: Page) {
  await sendOutpatientAndOpen(page, noShot)
  await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Từ chối' })
  await page.getByLabel('Lý do', { exact: true }).fill(REASON)
  await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sửa và nộp lại', exact: true })).toBeVisible()
}

/** Taps "Sửa và nộp lại" and waits for the wizard's check step. */
async function reapply(page: Page) {
  await page.getByRole('button', { name: 'Sửa và nộp lại', exact: true }).click()
  await expect(page).toHaveURL(/#\/claims\/[^/]+\/edit$/)
  await expect(supplementField(page)).toBeVisible()
}

function supplementField(page: Page) {
  return page.getByLabel('Thông tin bổ sung (gửi kèm trong email)', { exact: true })
}

const buildButton = (page: Page) => page.getByRole('button', { name: 'Dựng hai tệp PDF', exact: true })
const openMailButton = (page: Page) => page.getByRole('button', { name: 'Mở email đã điền', exact: true })

/** Taps "Mở email đã điền" and returns the mailto: URL the app navigated to, read from the Navigation API. */
async function openMail(page: Page): Promise<{ subject: string; body: string }> {
  await page.evaluate(() => {
    const target = window as unknown as { navigation: EventTarget; ptiMailto?: string }
    target.navigation.addEventListener('navigate', (event) => {
      const { url } = (event as Event & { destination: { url: string } }).destination
      if (url.startsWith('mailto:')) target.ptiMailto = url
    })
  })
  await openMailButton(page).click()
  const read = () => page.evaluate(() => (window as unknown as { ptiMailto?: string }).ptiMailto ?? '')
  await expect.poll(read).toMatch(/^mailto:/)
  const params = new URLSearchParams((await read()).split('?')[1])
  return { subject: params.get('subject') ?? '', body: params.get('body') ?? '' }
}

/** Saves the built files and returns them parsed, after checking that exactly `count` downloads happen. */
async function saveBuiltFiles(page: Page, count: number) {
  const downloads: Download[] = []
  const collect = (download: Download) => downloads.push(download)
  page.on('download', collect)
  await page.getByRole('button', { name: 'Lưu hai tệp PDF', exact: true }).click()
  await expect.poll(() => downloads.length, { timeout: 15_000 }).toBe(count)
  await page.waitForTimeout(500)
  expect(downloads).toHaveLength(count)
  page.off('download', collect)
  return Promise.all(downloads.map(readPdf))
}

async function confirmSent(page: Page) {
  await page.getByRole('button', { name: 'Tôi đã gửi email', exact: true }).click()
  await expect(page.getByText(/^Hồ sơ đã gửi\./)).toBeVisible()
}

test.describe('claim-submission.supplement: a supplement by text', () => {
  test.setTimeout(180_000)

  test('claim-submission.supplement.rebuild-first: a need_info claim has no built files and no send step until it is built again', async ({
    page,
  }) => {
    await sendOutpatientAndOpen(page, noShot)
    const previous = (await storedClaim(page)).bundleFileIds
    expect(previous.length).toBeGreaterThan(0)

    await recordNeedInfo(page)
    await page.getByRole('link', { name: 'Bổ sung chứng từ và gửi lại', exact: true }).click()
    await expect(buildButton(page)).toBeVisible()
    await expect(page.getByText('Dựng hai tệp PDF trước khi gửi.', { exact: true })).toBeVisible()
    await expect(openMailButton(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Tôi đã gửi email', exact: true })).toHaveCount(0)

    expect((await storedClaim(page)).bundleFileIds).toEqual([])
    const files = await storedRows<{ id: string; deleted: number }>(page, 'files')
    expect(files.filter((f) => previous.includes(f.id)).map((f) => f.deleted)).toEqual(previous.map(() => 1))
  })

  test('claim-submission.supplement.text-only: text typed and built at once is sent by mailto with only the claim form', async ({
    page,
  }) => {
    await openSupplement(page)
    await expect(page.getByText(REQUEST, { exact: true })).toBeVisible()

    // Build is tapped straight from the text field: nothing else blurs it or waits for the autosave first.
    await supplementField(page).fill(SUPPLEMENT)
    await buildButton(page).click()
    await expect(openMailButton(page)).toBeVisible({ timeout: 60_000 })

    const files = await saveBuiltFiles(page, 1)
    expect(files[0].name).toMatch(/^GYC .+\.pdf$/)
    const mail = await openMail(page)
    expect(mail.subject).toMatch(/^\[Bổ sung\] /)
    expect(mail.body).toContain(`Thông tin bổ sung:\n${SUPPLEMENT}\n`)
    expect(mail.body.split('Tệp đính kèm:\n')[1].split('\n\n')[0]).toBe(`- ${files[0].name}`)

    await confirmSent(page)
    const claim = await storedClaim(page)
    expect(claim.status).toBe('submitted')
    expect(claim.supplementText).toBeNull()
    expect((await storedEvents(page)).at(-1)).toMatchObject({ status: 'submitted', note: SUPPLEMENT })
  })
})

test.describe('claim-tracking.reapply: a rejected claim is sent again', () => {
  test.setTimeout(180_000)

  test('claim-tracking.reapply.reopen: "Sửa và nộp lại" makes a draft that opens at the check step with the reason', async ({
    page,
  }) => {
    await sendAndReject(page)
    await reapply(page)

    await expect(page.getByText('Lý do từ chối', { exact: true })).toBeVisible()
    await expect(page.getByText(REASON, { exact: true })).toBeVisible()
    await expect(page.locator('#claim-section-type')).toBeVisible()
    await expect(buildButton(page)).toBeVisible()
    expect((await storedClaim(page)).status).toBe('draft')
    expect((await storedEvents(page)).at(-1)).toMatchObject({ status: 'draft', note: 'Mở lại để nộp lại' })
  })

  test('claim-tracking.reapply.send, claim-tracking.reapply.after-send: the resubmission has all documents and the explanation, then is submitted', async ({
    page,
  }) => {
    await sendAndReject(page)
    const firstSubmittedAt = (await storedClaim(page)).submittedAt!
    expect(firstSubmittedAt).not.toBeNull()
    await reapply(page)

    await supplementField(page).fill(EXPLANATION)
    await buildButton(page).click()
    await expect(openMailButton(page)).toBeVisible({ timeout: 60_000 })

    const [form, attachments] = await saveBuiltFiles(page, 2)
    expect(form.name).toMatch(/^GYC .+\.pdf$/)
    // One page for each of the 3 documents (invoice, prescription, itemised list), at least.
    expect(attachments.pages).toBeGreaterThanOrEqual(3)
    const mail = await openMail(page)
    expect(mail.subject.startsWith('[Nộp lại] HS YCBT – '), mail.subject).toBe(true)
    expect(mail.body).toContain(`Thông tin bổ sung:\n${EXPLANATION}\n`)

    const beforeSend = Date.now()
    await confirmSent(page)
    const claim = await storedClaim(page)
    expect(claim.status).toBe('submitted')
    expect(claim.submittedAt).toBeGreaterThanOrEqual(beforeSend)
    expect(claim.submittedAt).toBeGreaterThan(firstSubmittedAt)
    expect(claim.rejectionReason).toBeNull()
    expect(claim.supplementText).toBeNull()
    expect((await storedEvents(page)).at(-1)).toMatchObject({ status: 'submitted', note: EXPLANATION })
  })
})

/**
 * The panel at the top of the check step: its box and text field come before the first field, stay inside the wizard's
 * content column, cause no sideways scroll, and the field and the build button are touch targets.
 */
async function expectPanelLayout(page: Page, viewport: string, label: string, text: string, shot: string) {
  const heading = page.getByText(label, { exact: true })
  await expect(heading).toBeVisible()
  await expect(page.getByText(text, { exact: true })).toBeVisible()
  const box = await heading.locator('..').boundingBox()
  const field = await supplementField(page).boundingBox()
  const first = page.locator('#claim-section-type')
  const column = await first.boundingBox()
  const firstControl = await first.locator('button, input, select').first().boundingBox()
  if (!box || !field || !column || !firstControl) throw new Error('panel or first field not rendered')

  expect(box.y + box.height).toBeLessThanOrEqual(field.y)
  expect(field.y + field.height).toBeLessThanOrEqual(firstControl.y)
  for (const part of [box, field]) {
    expect(part.x).toBeGreaterThanOrEqual(column.x - 1)
    expect(part.x + part.width).toBeLessThanOrEqual(column.x + column.width + 1)
  }
  await expectTouchTarget(supplementField(page))
  await expectTouchTarget(buildButton(page))
  await probe(page, viewport, shot)
}

for (const [viewport, size] of [
  ['narrow', NARROW],
  ['wide', WIDE],
] as const) {
  test.describe(`supplement and reapply panel at ${size.width} px`, () => {
    test.use({ viewport: size })
    test.setTimeout(180_000)

    test(`claim-submission.supplement.layout.${viewport}: the request box and the text come before the first field`, async ({
      page,
    }) => {
      await openSupplement(page)
      await expectPanelLayout(page, viewport, 'PTI yêu cầu bổ sung', REQUEST, 'supplement-panel')
    })

    test(`claim-tracking.reapply.layout.${viewport}: the reason box and the text come before the first field`, async ({
      page,
    }) => {
      await sendAndReject(page)
      await reapply(page)
      await expectPanelLayout(page, viewport, 'Lý do từ chối', REASON, 'reapply-panel')
    })
  })
}
