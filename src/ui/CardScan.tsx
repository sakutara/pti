import { useEffect, useRef, useState } from 'preact/hooks'
import { cardFieldsFromLines, cardImageFromPdf, CARD_PDF_MAX_BYTES, CardPdfRefused, readCardFields, type CardPdfRefusal } from '../data/card-scan'
import { getBlob } from '../data/files-repo'
import { initOcrModel, ocrModel, OCR_MODEL_BYTES } from '../data/ocr-model'
import { db } from '../db/db'
import type { CardFields } from '../domain/card-ocr'
import { todayIso } from '../lib/dates'
import { hasTextLayer, pdfPageCount } from '../lib/pdf-read'
import { t } from '../i18n'
import { IconButton } from './IconButton'
import { OcrModelBanner } from './OcrModelBanner'
import { PdfPagePicker } from './PdfPagePicker'

export interface CardScanProps {
  /** Card photo already stored for this person, if any. */
  fileId: string | null
  /**
   * A new photo was picked. The page stores it now (existing person) or after the person is saved (new person).
   * Rejecting means the photo could not be stored. A PDF card arrives here as a JPEG, never as the PDF.
   */
  onImage(file: File): Promise<void> | void
  /** Fields read from the photo; the page copies them onto its form. */
  onFields(fields: CardFields): void
}

type ReadState =
  | { status: 'idle' }
  | { status: 'rendering' }
  | { status: 'reading' }
  | { status: 'done'; count: number }
  | { status: 'nothing' }
  | { status: 'failed' }

interface Chooser {
  file: Blob
  pages: number
  opener: HTMLElement | null
}

/** The PDF's password error, as pdf.js names it; any other failure to open the file means it is damaged. */
function refusalOf(err: unknown): CardPdfRefusal {
  return (err as { name?: string } | null)?.name === 'PasswordException' ? 'encrypted' : 'corrupt'
}

/**
 * Card photo first: take or pick the front of the card (PTI cards have no back), store it, and read the person's
 * details from it on the device to fill the form below. A PDF e-card is turned into a JPEG of the chosen page
 * (the PDF itself is never stored). Without the reading model the photo is still kept and the reading starts once
 * the user downloads the model.
 */
export function CardScan({ fileId, onImage, onFields }: CardScanProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [image, setImage] = useState<File | null>(null)
  const [read, setRead] = useState<ReadState>({ status: 'idle' })
  const [saveFailed, setSaveFailed] = useState(false)
  const [refusal, setRefusal] = useState<CardPdfRefusal | null>(null)
  const [chooser, setChooser] = useState<Chooser | null>(null)
  /** The stored photo waits for the reading model to be ready before it is read. */
  const [waiting, setWaiting] = useState(false)
  const captureRef = useRef<HTMLInputElement>(null)
  const pickRef = useRef<HTMLInputElement>(null)
  /** The button that opened the file picker; focus returns to it when the page chooser closes. */
  const openerRef = useRef<HTMLElement | null>(null)
  const model = ocrModel.value.state

  // Thumbnail: the photo just picked, else the stored one.
  useEffect(() => {
    let alive = true
    let created: string | null = null
    const show = (blob: Blob | undefined) => {
      if (!alive || !blob) return
      created = URL.createObjectURL(blob)
      setUrl(created)
    }
    setUrl(null)
    if (image) show(image)
    else if (fileId) getBlob(db, fileId).then(show).catch(() => {})
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
    }
  }, [fileId, image])

  async function runOcr(file: File) {
    setRead({ status: 'reading' })
    try {
      const fields = await readCardFields(file)
      const count = Object.keys(fields).length
      if (count === 0) {
        setRead({ status: 'nothing' })
        return
      }
      onFields(fields)
      setRead({ status: 'done', count })
    } catch {
      setRead({ status: 'failed' })
    }
  }

  // A photo waiting for the model is read as soon as the model is ready.
  useEffect(() => {
    if (model === 'ready' && image && waiting) {
      setWaiting(false)
      void runOcr(image)
    }
  }, [model, image, waiting])

  /** Keeps the card (a photo or the JPEG of a PDF page) and reads it: from the text layer, or with the model. */
  async function storeCard(file: File, textLines: readonly string[] | null) {
    setRead({ status: 'idle' })
    try {
      await onImage(file)
    } catch {
      setSaveFailed(true)
    }
    // Shown once stored; the reading below starts only for a photo or a scanned page.
    setImage(file)
    if (textLines !== null && hasTextLayer(textLines)) {
      setWaiting(false)
      const fields = cardFieldsFromLines(textLines, todayIso())
      const count = Object.keys(fields).length
      if (count === 0) {
        setRead({ status: 'nothing' })
        return
      }
      onFields(fields)
      setRead({ status: 'done', count })
      return
    }
    setWaiting(true)
    // Reads the stored model state only now, so nothing about OCR runs before the user picks a photo.
    await initOcrModel().catch(() => {})
  }

  /** Renders one page of a PDF to a JPEG and keeps it as the card; a refused PDF keeps the previous card. */
  async function useCardPage(file: Blob, page: number) {
    setRead({ status: 'rendering' })
    let card: Awaited<ReturnType<typeof cardImageFromPdf>>
    try {
      card = await cardImageFromPdf(file, page)
    } catch (err) {
      setRead({ status: 'idle' })
      setRefusal(err instanceof CardPdfRefused ? err.reason : 'corrupt')
      return
    }
    const jpeg = new File([card.image], 'card-front.jpg', { type: 'image/jpeg' })
    await storeCard(jpeg, card.textLines)
  }

  async function pickPdf(file: Blob) {
    if (file.size > CARD_PDF_MAX_BYTES) {
      setRefusal('too-large')
      return
    }
    let pages: number
    try {
      pages = await pdfPageCount(file)
    } catch (err) {
      setRefusal(refusalOf(err))
      return
    }
    if (pages > 1) {
      setChooser({ file, pages, opener: openerRef.current })
      return
    }
    await useCardPage(file, 1)
  }

  async function onPicked(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setSaveFailed(false)
    setRefusal(null)
    setRead({ status: 'idle' })
    if (file.type === 'application/pdf') {
      await pickPdf(file)
      return
    }
    await storeCard(file, null)
  }

  const busy = read.status === 'reading' || read.status === 'rendering'
  const hasImage = url !== null

  return (
    <section aria-labelledby="card-scan-heading" class="grid gap-3 rounded-xl border border-accent/40 bg-surface-2/50 p-3">
      <div class="grid gap-1">
        <h3 id="card-scan-heading" class="text-fluid-lg font-semibold text-ink">
          {t('cardScan.title')}
        </h3>
        <p class="text-fluid-sm text-ink-muted">{t('cardScan.intro')}</p>
      </div>

      <div class="flex flex-wrap items-start gap-3">
        <div class="flex aspect-[1.6/1] w-44 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-2 p-2 text-center text-fluid-sm text-ink-muted">
          {hasImage ? (
            <img src={url} alt={t('cardScan.thumb')} class="size-full object-cover" />
          ) : (
            <span>{t('cardScan.empty')}</span>
          )}
        </div>
        <div class="flex flex-col gap-2">
          <IconButton
            icon="camera"
            label={t('cardScan.capture')}
            showLabel
            variant="primary"
            disabled={busy}
            onClick={(e) => {
              openerRef.current = e.currentTarget as HTMLElement
              captureRef.current?.click()
            }}
          />
          <IconButton
            icon="image-pick"
            label={t('cardScan.pick')}
            showLabel
            disabled={busy}
            onClick={(e) => {
              openerRef.current = e.currentTarget as HTMLElement
              pickRef.current?.click()
            }}
          />
          {image && model === 'ready' && !busy ? (
            <IconButton icon="ocr-run" label={t('cardScan.readAgain')} showLabel onClick={() => void runOcr(image)} />
          ) : null}
        </div>
      </div>
      <p class="text-fluid-sm text-ink-muted">{t('cardScan.pdf.hint')}</p>

      <input
        ref={captureRef}
        type="file"
        accept="image/*"
        capture="environment"
        class="hidden"
        data-testid="card-scan-capture"
        onChange={(e) => void onPicked(e.currentTarget)}
      />
      <input
        ref={pickRef}
        type="file"
        accept="image/*,application/pdf"
        class="hidden"
        data-testid="card-scan-pick"
        onChange={(e) => void onPicked(e.currentTarget)}
      />

      {chooser ? (
        <PdfPagePicker
          file={chooser.file}
          pages={chooser.pages}
          opener={chooser.opener}
          onPick={(page) => {
            const file = chooser.file
            setChooser(null)
            void useCardPage(file, page)
          }}
          onCancel={() => setChooser(null)}
        />
      ) : null}

      {saveFailed ? (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {t('card.saveFailed')}
        </p>
      ) : null}

      {refusal ? (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {t(`cardScan.pdf.refused.${refusal}`)}
        </p>
      ) : null}

      <p role="status" class="text-fluid-sm text-ink empty:hidden">
        {read.status === 'rendering'
          ? t('documents.page.loading')
          : read.status === 'reading'
            ? t('cardScan.reading')
            : read.status === 'done'
              ? t('cardScan.filled', { n: read.count })
              : read.status === 'nothing'
                ? t('cardScan.nothing')
                : read.status === 'failed'
                  ? t('cardScan.failed')
                  : ''}
      </p>

      {image && waiting && model !== 'ready' ? (
        <OcrModelBanner
          pendingCount={1}
          offer={t('cardScan.modelOffer', { mb: Math.round(OCR_MODEL_BYTES / 1_000_000) })}
        />
      ) : null}
    </section>
  )
}
