import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from '../i18n'
import { renderPage } from '../lib/pdf-read'
import { IconButton } from './IconButton'

/** Long edge, in px, of a PDF page rendered for the chooser. */
const PAGE_LONG_EDGE = 1600

export interface PdfPagePickerProps {
  /** The PDF file, as picked. */
  file: Blob
  /** Number of pages in the PDF (more than one). */
  pages: number
  /** Element focused before the chooser opened; focus returns to it on close. */
  opener: HTMLElement | null
  /** The user picked the page shown (1-based). The chooser has already closed. */
  onPick(page: number): void
  /** The user cancelled (Hủy, close button or Esc). The chooser has already closed. */
  onCancel(): void
}

type ImageState = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error' }

/**
 * Chooser for the page of a multi-page PDF that holds the card, in a native `<dialog>` opened with `showModal()`.
 * Starts on page 1; focus goes to "Dùng trang này" on open and back to `opener` on close.
 */
export function PdfPagePicker({ file, pages, opener, onPick, onCancel }: PdfPagePickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const doneRef = useRef(false)
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel
  const openerRef = useRef(opener)
  openerRef.current = opener

  const [index, setIndex] = useState(0)
  const [image, setImage] = useState<ImageState>({ status: 'loading' })

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    let url: string | null = null
    setImage({ status: 'loading' })
    void renderPage(file, index + 1, PAGE_LONG_EDGE)
      .then((blob) => {
        if (!alive) return
        url = URL.createObjectURL(blob)
        setImage({ status: 'ready', url })
      })
      .catch(() => {
        if (alive) setImage({ status: 'error' })
      })
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, index])

  const finish = (after: () => void) => {
    if (doneRef.current) return
    doneRef.current = true
    dialogRef.current?.close()
    openerRef.current?.focus()
    after()
  }

  const go = (delta: number) => setIndex((i) => Math.min(Math.max(0, i + delta), Math.max(0, pages - 1)))

  let body
  if (image.status === 'loading') {
    body = <p class="text-fluid-sm text-ink-muted">{t('documents.page.loading')}</p>
  } else if (image.status === 'error') {
    body = <p class="px-gutter text-center text-fluid-sm text-ink-muted">{t('documents.viewer.unreadable')}</p>
  } else {
    body = <img src={image.url} alt={t('cardScan.pdf.alt', { n: index + 1 })} class="max-h-full max-w-full object-contain" />
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="pdf-page-picker-title"
      onCancel={(e) => {
        e.preventDefault()
        finish(() => onCancelRef.current())
      }}
      class="m-0 h-dvh max-h-none w-full max-w-none bg-surface p-0 text-ink inset-0 md:m-auto md:h-[min(90dvh,48rem)] md:max-h-[90dvh] md:w-[calc(100%-4rem)] md:max-w-3xl md:rounded-xl backdrop:bg-black/60"
    >
      <div class="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:h-[min(90dvh,48rem)]">
        <header class="flex items-start gap-2 border-b border-surface-2 px-gutter py-2">
          <h2 id="pdf-page-picker-title" class="min-w-0 flex-1 truncate text-fluid-lg font-semibold">
            {t('cardScan.pdf.title')}
          </h2>
          <IconButton icon="close" label={t('common.cancel')} onClick={() => finish(() => onCancelRef.current())} />
        </header>

        <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto p-gutter">{body}</div>

        <footer class="flex flex-col gap-2 border-t border-surface-2 px-gutter py-2">
          <div class="flex items-center justify-between gap-2">
            <IconButton
              icon="chevron-left"
              label={t('documents.viewer.previous')}
              disabled={index <= 0}
              onClick={() => go(-1)}
            />
            <p aria-live="polite" class="text-fluid-sm text-ink-muted">
              {t('cardScan.pdf.counter', { n: index + 1, total: pages })}
            </p>
            <IconButton
              icon="chevron-right"
              label={t('documents.viewer.next')}
              disabled={index >= pages - 1}
              onClick={() => go(1)}
            />
          </div>
          <div class="flex items-center justify-end gap-2">
            <IconButton
              icon="close"
              label={t('common.cancel')}
              showLabel
              onClick={() => finish(() => onCancelRef.current())}
            />
            <IconButton
              icon="check"
              label={t('cardScan.pdf.use')}
              showLabel
              variant="primary"
              data-autofocus
              onClick={() => {
                const page = index + 1
                finish(() => onPickRef.current(page))
              }}
            />
          </div>
        </footer>
      </div>
    </dialog>
  )
}
