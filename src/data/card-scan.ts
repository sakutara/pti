/*
 * Reads a card photo on the device twice (prepared: grey, contrast, scale; and as taken) → VietOCR → parseCardText,
 * then merges both readings. A fresh worker is made
 * per card and stopped afterwards, so the ~100 MB model is not kept in memory on the person page.
 */
import { mergeCardFields, parseCardText, type CardFields } from '../domain/card-ocr'
import { createOcrEngine, type OcrEngine } from '../lib/ocr-engine'
import { prepareForOcr } from '../lib/imagePreprocess'
import { readPdfPage, renderPage } from '../lib/pdf-read'
import { todayIso } from '../lib/dates'

/** A card PDF larger than this is refused before it is read. */
export const CARD_PDF_MAX_BYTES = 20 * 1024 * 1024

export type CardPdfRefusal = 'encrypted' | 'corrupt' | 'too-large'

/** A card PDF that cannot be used; `reason` tells the caller which message to show. */
export class CardPdfRefused extends Error {
  readonly reason: CardPdfRefusal
  constructor(reason: CardPdfRefusal) {
    super(`card PDF refused: ${reason}`)
    this.name = 'CardPdfRefused'
    this.reason = reason
  }
}

/**
 * The chosen page of a card PDF as a JPEG (longest edge at most 2000 px) plus its text layer lines.
 * Refuses with `CardPdfRefused` for a password, a damaged file or a file over CARD_PDF_MAX_BYTES.
 */
export async function cardImageFromPdf(file: Blob, pageNumber: number): Promise<{ image: Blob; textLines: string[] }> {
  if (file.size > CARD_PDF_MAX_BYTES) throw new CardPdfRefused('too-large')
  let reading: Awaited<ReturnType<typeof readPdfPage>>
  try {
    reading = await readPdfPage(file, pageNumber)
  } catch (err) {
    if (err instanceof RangeError) throw err
    throw new CardPdfRefused('corrupt')
  }
  if (reading.encrypted) throw new CardPdfRefused('encrypted')
  const image = await renderPage(file, pageNumber, 2000)
  return { image, textLines: reading.textLines }
}

/** Card fields from the text-layer lines of a PDF page; no reading model is needed. */
export function cardFieldsFromLines(lines: readonly string[], today: string): CardFields {
  return parseCardText(lines, today)
}

export interface CardScanDeps {
  createEngine?: () => OcrEngine
  prepare?: (image: Blob) => Promise<Blob>
  today?: () => string
}

export async function readCardFields(image: Blob, deps: CardScanDeps = {}): Promise<CardFields> {
  const engine = (deps.createEngine ?? createOcrEngine)()
  try {
    const today = (deps.today ?? todayIso)()
    const prepared = await (deps.prepare ?? prepareForOcr)(image)
    const first = parseCardText(await engine.recognize(prepared), today)
    // Second reading of the untouched photo: it keeps word spacing the high-contrast copy can lose.
    const second = parseCardText(await engine.recognize(image), today)
    return mergeCardFields(first, second)
  } finally {
    engine.terminate()
  }
}
