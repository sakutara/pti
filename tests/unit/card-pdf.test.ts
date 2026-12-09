import { describe, it, expect, afterAll, vi } from 'vitest'
import { Blob as NodeBlob } from 'node:buffer'
// pdf.js reads its worker from a global when one is present, so tests skip the browser-only worker URL.
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'
import { cardFieldsFromLines, cardImageFromPdf, CARD_PDF_MAX_BYTES, CardPdfRefused } from '../../src/data/card-scan'
import { renderPage } from '../../src/lib/pdf-read'

// Canvas is browser-only: the page render is replaced; the text layer is read by the real pdf.js code.
vi.mock('../../src/lib/pdf-read', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/pdf-read')>()
  return {
    ...actual,
    renderPage: vi.fn(async () => new NodeBlob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }) as unknown as Blob),
  }
})

vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

/**
 * Minimal PDF with one Helvetica text line per entry, one entry per page. With `encrypted`, the Encrypt dictionary
 * carries a user password the empty password does not open.
 */
function buildPdf(pages: string[][], encrypted = false): Uint8Array {
  const n = pages.length
  const fontId = 3 + 2 * n
  const encryptId = 4 + 2 * n
  const objects = new Map<number, string>()
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>')
  objects.set(2, `<< /Type /Pages /Kids [${pages.map((_, k) => `${3 + 2 * k} 0 R`).join(' ')}] /Count ${n} >>`)
  objects.set(fontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((lines, k) => {
    const contentId = 4 + 2 * k
    objects.set(3 + 2 * k, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`)
    const body = lines
      .map((line, i) => `BT /F1 12 Tf 50 ${800 - 20 * i} Td (${line.replace(/[\\()]/g, '\\$&')}) Tj ET`)
      .join('\n')
    objects.set(contentId, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`)
  })
  if (encrypted) objects.set(encryptId, `<< /Filter /Standard /V 1 /R 2 /O <${'11'.repeat(32)}> /U <${'22'.repeat(32)}> /P -4 >>`)

  const maxId = encrypted ? encryptId : fontId
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let id = 1; id <= maxId; id++) {
    offsets[id] = out.length
    out += `${id} 0 obj\n${objects.get(id)}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`
  for (let id = 1; id <= maxId; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  const id = '<00112233445566778899aabbccddeeff>'
  const encrypt = encrypted ? `/Encrypt ${encryptId} 0 R /ID [${id} ${id}] ` : ''
  out += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R ${encrypt}>>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

const pdfBlob = (bytes: Uint8Array) => new NodeBlob([bytes], { type: 'application/pdf' }) as unknown as Blob
const TODAY = '2026-12-09'

describe('card-scan.pdf.one-page: card image from a one-page PDF', () => {
  it('card-scan.pdf.one-page: renders the chosen page as a JPEG of at most 2000 px on its longest edge', async () => {
    const file = pdfBlob(buildPdf([['Full name: NGUYEN VAN THE']]))
    const { image } = await cardImageFromPdf(file, 1)
    expect(image.type).toBe('image/jpeg')
    expect(renderPage).toHaveBeenCalledWith(file, 1, 2000)
  })

  it('card-scan.pdf.one-page: returns the text lines of the chosen page', async () => {
    const file = pdfBlob(buildPdf([['Full name: NGUYEN VAN THE'], ['Other page']]))
    const { textLines } = await cardImageFromPdf(file, 1)
    expect(textLines).toEqual(['Full name: NGUYEN VAN THE'])
  })

  it('card-scan.pdf.one-page: CARD_PDF_MAX_BYTES is 20 MB', () => {
    expect(CARD_PDF_MAX_BYTES).toBe(20 * 1024 * 1024)
  })
})

describe('card-scan.pdf.text-layer: card fields from the PDF text layer', () => {
  it('card-scan.pdf.text-layer: reads the full name from the page text without any OCR engine', async () => {
    const file = pdfBlob(buildPdf([['Full name: NGUYEN VAN THE']]))
    const { textLines } = await cardImageFromPdf(file, 1)
    const fields = cardFieldsFromLines(textLines, TODAY)
    expect(fields.fullName).toBe('Nguyen Van The')
  })

  it('card-scan.pdf.text-layer: cardFieldsFromLines reads fields from given lines', () => {
    const fields = cardFieldsFromLines(['Full name: NGUYEN VAN THE'], TODAY)
    expect(fields.fullName).toBe('Nguyen Van The')
  })
})

describe('card-scan.pdf.refused: password, damaged and oversized PDFs are refused with distinct reasons', () => {
  it('card-scan.pdf.refused: a password-protected PDF is refused as encrypted', async () => {
    const file = pdfBlob(buildPdf([['Full name: NGUYEN VAN THE']], true))
    const err = await cardImageFromPdf(file, 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CardPdfRefused)
    expect((err as CardPdfRefused).reason).toBe('encrypted')
  })

  it('card-scan.pdf.refused: a damaged PDF is refused as corrupt', async () => {
    const file = pdfBlob(new TextEncoder().encode('%PDF-1.4\nthis is not a pdf at all'))
    const err = await cardImageFromPdf(file, 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CardPdfRefused)
    expect((err as CardPdfRefused).reason).toBe('corrupt')
  })

  it('card-scan.pdf.refused: a PDF larger than 20 MB is refused as too large', async () => {
    const file = pdfBlob(new Uint8Array(CARD_PDF_MAX_BYTES + 1))
    const err = await cardImageFromPdf(file, 1).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CardPdfRefused)
    expect((err as CardPdfRefused).reason).toBe('too-large')
  })

  it('card-scan.pdf.refused: a refusal never renders an image', async () => {
    vi.mocked(renderPage).mockClear()
    await cardImageFromPdf(pdfBlob(buildPdf([['Full name: NGUYEN VAN THE']], true)), 1).catch(() => undefined)
    expect(renderPage).not.toHaveBeenCalled()
  })
})
