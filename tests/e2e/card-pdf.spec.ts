import { test, expect, type Locator, type Page } from '@playwright/test'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

/** Card PDFs are built here, not read from fixtures. Local helpers only; nothing is shared with helpers.ts. */

const CARD_PDF_MAX_BYTES = 20 * 1024 * 1024
const CHOOSER_TITLE = 'Chọn trang có thẻ'
const THUMB_ALT = 'Ảnh thẻ bảo hiểm'
const WALLET_ALT = 'Thẻ bảo hiểm của Nguyễn Văn A'

/** Completes onboarding with the fixed holder and closes the install hint when it appears. */
async function onboard(page: Page) {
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

/** Holder edit page, where the card section lives. */
async function openHolderEdit(page: Page) {
  await page.goto('./')
  await onboard(page)
  await page.getByRole('link', { name: 'Tài khoản', exact: true }).click()
  await page.getByRole('link', { name: /Nguyễn Văn A/ }).click()
  await expect(page.getByRole('heading', { name: 'Nguyễn Văn A', exact: true })).toBeVisible()
}

/** A PDF with `pages` pages, each with a bordered card-like frame and a label. Built with pdf-lib. */
async function makePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= pages; n++) {
    const page = doc.addPage([540, 340])
    page.drawRectangle({ x: 30, y: 30, width: 480, height: 280, borderWidth: 2, borderColor: rgb(0.1, 0.3, 0.6) })
    page.drawText(`PTI E-CARD PAGE ${n}`, { x: 60, y: 260, size: 22, font })
    page.drawText('Member card for e2e', { x: 60, y: 200, size: 14, font })
  }
  return Buffer.from(await doc.save())
}

/** Three pages that tell each other apart: a different size and a solid colour each (red, green, blue). */
async function makeDistinctPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const pages: Array<{ size: [number, number]; colour: [number, number, number] }> = [
    { size: [540, 340], colour: [1, 0, 0] },
    { size: [400, 300], colour: [0, 1, 0] },
    { size: [300, 500], colour: [0, 0, 1] },
  ]
  for (const { size, colour } of pages) {
    const page = doc.addPage(size)
    page.drawRectangle({ x: 0, y: 0, width: size[0], height: size[1], color: rgb(...colour) })
  }
  return Buffer.from(await doc.save())
}

/** One page of 2400 x 1600 pt: rendered at its natural size it would have a 2400 px edge, above the 2000 px card limit. */
async function makeLargePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([2400, 1600])
  page.drawRectangle({ x: 0, y: 0, width: 2400, height: 1600, color: rgb(0.9, 0.9, 0.2) })
  return Buffer.from(await doc.save())
}

/** Object list to a PDF file with a correct cross-reference table. `trailerExtra` is added to the trailer. */
function assemblePdf(objects: string[], trailerExtra: string): Buffer {
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'))
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = Buffer.byteLength(body, 'latin1')
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} ${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

/** A password-protected PDF: the empty user password does not open it, so the reader asks for one. */
function encryptedPdf(): Buffer {
  const hex32 = (seed: number) => Array.from({ length: 32 }, (_, i) => ((seed * 31 + i * 7) & 0xff).toString(16).padStart(2, '0')).join('')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 540 340] >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${hex32(3)}> /U <${hex32(5)}> /P -4 >>`,
  ]
  return assemblePdf(objects, '/Encrypt 4 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]')
}

/** Not a PDF at all: the reader cannot open it. */
function corruptPdf(): Buffer {
  return Buffer.from('%PDF-1.4\nthis is not a readable card, just text\n', 'latin1')
}

/** A valid one-page PDF padded past the 20 MB limit (the padding is spaces after %%EOF). */
async function oversizedPdf(): Promise<Buffer> {
  const valid = await makePdf(1)
  const padded = Buffer.concat([valid, Buffer.alloc(CARD_PDF_MAX_BYTES + 1024 - valid.length, 0x20)])
  expect(padded.length).toBeGreaterThan(CARD_PDF_MAX_BYTES)
  return padded
}

function pdfUpload(name: string, buffer: Buffer) {
  return { name, mimeType: 'application/pdf', buffer }
}

/** The page chooser, a native dialog with the title as its name. */
function chooser(page: Page): Locator {
  return page.getByRole('dialog', { name: CHOOSER_TITLE, exact: true })
}

function thumbnail(page: Page): Locator {
  return page.getByRole('img', { name: THUMB_ALT, exact: true })
}

interface CardFileRow {
  id: string
  mime: string
  blobType: string
}

interface StoredCards {
  /** The holder's cardFrontFileId as stored on the person record. */
  cardFrontFileId: string | null
  /** Live card-front file records, any owner. */
  cardFiles: CardFileRow[]
  /** Records of any kind (live or deleted) whose mime or blob type is PDF. Must be 0: a PDF is never stored. */
  pdfRows: number
  /** The holder's stored card image decoded in the page: pixel size and the colour at its centre. Null when not decodable. */
  cardImage: CardImagePixels | null
}

interface CardImagePixels {
  width: number
  height: number
  /** RGB 0-255 at the centre pixel. */
  centre: [number, number, number]
}

/** Reads the app's IndexedDB directly (database "pti": files and persons stores). */
async function storedCards(page: Page): Promise<StoredCards> {
  return page.evaluate(async (): Promise<StoredCards> => {
    const readAll = (name: string) =>
      new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const idb = open.result
          const req = idb.transaction(name, 'readonly').objectStore(name).getAll()
          req.onsuccess = () => {
            idb.close()
            resolve(req.result as Array<Record<string, unknown>>)
          }
          req.onerror = () => reject(req.error)
        }
      })
    const files = await readAll('files')
    const persons = await readAll('persons')
    const holder = persons.find((p) => p.role === 'holder')
    const rows = files.map((f) => ({
      id: String(f.id),
      kind: f.kind,
      mime: String(f.mime),
      deleted: f.deleted,
      blobType: f.blob instanceof Blob ? f.blob.type : '',
    }))
    const front = files.find((f) => String(f.id) === holder?.cardFrontFileId && f.blob instanceof Blob)
    let cardImage: CardImagePixels | null = null
    if (front && front.blob instanceof Blob) {
      const bitmap = await createImageBitmap(front.blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no 2d canvas to decode the stored card')
      ctx.drawImage(bitmap, 0, 0)
      const [r, g, b] = ctx.getImageData(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1).data
      cardImage = { width: bitmap.width, height: bitmap.height, centre: [r, g, b] }
      bitmap.close()
    }
    return {
      cardFrontFileId: typeof holder?.cardFrontFileId === 'string' ? holder.cardFrontFileId : null,
      cardFiles: rows
        .filter((r) => r.kind === 'card-front' && r.deleted === 0)
        .map((r) => ({ id: r.id, mime: r.mime, blobType: r.blobType })),
      pdfRows: rows.filter((r) => r.mime === 'application/pdf' || r.blobType === 'application/pdf').length,
      cardImage,
    }
  })
}

test('card-scan.pdf.one-page: a one-page PDF is stored as one JPEG card, with no dialog and no PDF stored', async ({ page }) => {
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-one.pdf', await makeLargePdf()))

  await expect(thumbnail(page)).toBeVisible()
  await expect(chooser(page)).toHaveCount(0)

  const stored = await storedCards(page)
  expect(stored.cardFiles).toHaveLength(1)
  expect(stored.cardFiles[0].mime).toBe('image/jpeg')
  expect(stored.cardFiles[0].blobType).toBe('image/jpeg')
  expect(stored.cardFrontFileId).toBe(stored.cardFiles[0].id)
  expect(stored.pdfRows).toBe(0)

  const image = stored.cardImage
  if (image === null) throw new Error('the stored card is not a decodable image')
  // The 2400 pt source is scaled down to the card limit: the longest edge is at most 2000 px (and exactly 2000 here).
  expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(2000)
  expect(Math.max(image.width, image.height)).toBe(2000)
})

test('card-scan.pdf.pages: a three-page PDF opens the chooser at "Trang 1 / 3"; the chosen page is stored as the one JPEG', async ({ page }) => {
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-three.pdf', await makeDistinctPdf()))

  const dialog = chooser(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Trang 1 / 3', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('img', { name: 'Trang 1', exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Trang sau', exact: true }).click()
  await expect(dialog.getByText('Trang 2 / 3', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('img', { name: 'Trang 2', exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Dùng trang này', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(thumbnail(page)).toBeVisible()

  const stored = await storedCards(page)
  expect(stored.cardFiles).toHaveLength(1)
  expect(stored.cardFiles[0].mime).toBe('image/jpeg')
  expect(stored.cardFiles[0].blobType).toBe('image/jpeg')
  expect(stored.cardFrontFileId).toBe(stored.cardFiles[0].id)
  expect(stored.pdfRows).toBe(0)

  // Page 2 is the green 400 x 300 pt page: 2000 x 1500 px, centre green. Page 1 (red, 2000 x 1259) and page 3 (blue, 1200 x 2000) fail here.
  const image = stored.cardImage
  if (image === null) throw new Error('the stored card is not a decodable image')
  expect({ width: image.width, height: image.height }).toEqual({ width: 2000, height: 1500 })
  expect(image.centre[0]).toBeLessThan(80)
  expect(image.centre[1]).toBeGreaterThan(180)
  expect(image.centre[2]).toBeLessThan(80)
})

test('card-scan.pdf.refused: encrypted, damaged and over-20-MB PDFs are refused and the previous card stays', async ({ page }) => {
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-first.pdf', await makePdf(1)))
  await expect(thumbnail(page)).toBeVisible()
  const before = await storedCards(page)
  expect(before.cardFiles).toHaveLength(1)

  const refusals: Array<{ name: string; buffer: Buffer | Promise<Buffer>; message: RegExp }> = [
    { name: 'encrypted.pdf', buffer: encryptedPdf(), message: /mật khẩu/ },
    { name: 'damaged.pdf', buffer: corruptPdf(), message: /Không đọc được tệp PDF/ },
    { name: 'too-large.pdf', buffer: oversizedPdf(), message: /lớn hơn 20 MB/ },
  ]
  for (const refusal of refusals) {
    await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload(refusal.name, await refusal.buffer))
    await expect(page.getByRole('alert').filter({ hasText: refusal.message })).toBeVisible()
    await expect(chooser(page)).toHaveCount(0)
    // The previous card is still the stored one and still shown.
    expect(await storedCards(page)).toEqual(before)
    await expect(thumbnail(page)).toBeVisible()
  }
})

test('card-scan.pdf.wallet: a card stored from a PDF is shown full screen in the wallet with the device offline', async ({ page, context }) => {
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-one.pdf', await makePdf(1)))
  await expect(thumbnail(page)).toBeVisible()

  await context.setOffline(true)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  await page.evaluate(() => {
    location.hash = '#/wallet'
  })
  const card = page.getByRole('img', { name: WALLET_ALT, exact: true })
  await expect(card).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nguyễn Văn A', exact: true })).toBeVisible()
  await expect
    .poll(() => card.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0)

  // Full screen: the fixed container covers the viewport, the image fills the container and is letterboxed with object-contain.
  const shown = await card.evaluate((el) => {
    const img = el as HTMLImageElement
    const section = img.parentElement
    if (!section) throw new Error('the wallet image has no container')
    const box = (r: DOMRect) => ({ x: r.x, y: r.y, width: r.width, height: r.height })
    return {
      viewport: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
      container: box(section.getBoundingClientRect()),
      containerPosition: getComputedStyle(section).position,
      image: box(img.getBoundingClientRect()),
      objectFit: getComputedStyle(img).objectFit,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
    }
  })
  expect(shown.containerPosition).toBe('fixed')
  expect(shown.container).toEqual(expect.objectContaining({ x: 0, y: 0 }))
  expect(Math.abs(shown.container.width - shown.viewport.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(shown.container.height - shown.viewport.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(shown.image.width - shown.viewport.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(shown.image.height - shown.viewport.height)).toBeLessThanOrEqual(1)
  expect(shown.objectFit).toBe('contain')

  // The contained picture fits inside the viewport and touches it on one axis (no cropping, no thumbnail).
  const scale = Math.min(shown.viewport.width / shown.naturalWidth, shown.viewport.height / shown.naturalHeight)
  const fittedW = shown.naturalWidth * scale
  const fittedH = shown.naturalHeight * scale
  expect(fittedW).toBeLessThanOrEqual(shown.viewport.width + 0.5)
  expect(fittedH).toBeLessThanOrEqual(shown.viewport.height + 0.5)
  expect(Math.min(Math.abs(fittedW - shown.viewport.width), Math.abs(fittedH - shown.viewport.height))).toBeLessThanOrEqual(1)
})

test('card-scan.pdf.layout.narrow: at 360 px the page image and its controls fit without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-three.pdf', await makePdf(3)))

  const dialog = chooser(page)
  const image = dialog.getByRole('img', { name: 'Trang 1', exact: true })
  await expect(image).toBeVisible()
  const controls = [
    dialog.getByRole('button', { name: 'Trang trước', exact: true }),
    dialog.getByRole('button', { name: 'Trang sau', exact: true }),
    dialog.getByRole('button', { name: 'Dùng trang này', exact: true }),
    // The footer's Hủy; the header close button has the same name.
    dialog.locator('footer').getByRole('button', { name: 'Hủy', exact: true }),
  ]
  for (const control of controls) await expect(control).toBeVisible()

  for (const target of [image, ...controls]) {
    const box = await target.boundingBox()
    if (!box) throw new Error('element has no bounding box')
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(360)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('card-scan.pdf.layout.wide: at 1280 px the page chooser is a centred dialog no wider than 48rem', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openHolderEdit(page)
  await page.getByTestId('card-scan-pick').setInputFiles(pdfUpload('card-three.pdf', await makePdf(3)))

  const dialog = chooser(page)
  await expect(dialog).toBeVisible()
  expect(await dialog.evaluate((el) => el.matches(':modal'))).toBe(true)

  const box = await dialog.boundingBox()
  if (!box) throw new Error('dialog has no bounding box')
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  expect(box.width).toBeLessThanOrEqual(48 * rem + 0.5)
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
