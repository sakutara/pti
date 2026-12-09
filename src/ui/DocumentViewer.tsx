import { useEffect, useRef, useState } from 'preact/hooks'
import { getBlob } from '../data/files-repo'
import { db } from '../db/db'
import type { DocumentRecord } from '../domain/document-types'
import { t } from '../i18n'
import { formatDateVi } from '../lib/format-date'
import { formatVnd } from '../lib/money'
import { pdfPageCount, renderPage } from '../lib/pdf-read'
import { categoryLabel } from './DocumentCard'
import { IconButton } from './IconButton'

/** Long edge, in px, of a PDF page rendered for the viewer. */
const PAGE_LONG_EDGE = 1600

/** One page the viewer can show, flattened over every document of the claim in display order. */
interface ViewerPage {
  /** Index of the document in the `documents` prop. */
  docIndex: number
  fileId: string
  /** 1-based page inside its file (a PDF may have several). */
  filePage: number
  pdf: boolean
  /** 1-based page inside its document, and the document's page count. */
  pageNo: number
  pageTotal: number
}

/**
 * Pages of every document in order. A missing file or an unreadable PDF still counts as one page, so paging
 * moves past it and the page itself shows the "unreadable" message.
 */
async function listPages(documents: DocumentRecord[]): Promise<ViewerPage[]> {
  const pages: ViewerPage[] = []
  for (const [docIndex, doc] of documents.entries()) {
    const filePages: Omit<ViewerPage, 'pageNo' | 'pageTotal'>[] = []
    for (const fileId of doc.fileIds) {
      const blob = await getBlob(db, fileId).catch(() => undefined)
      const pdf = blob?.type === 'application/pdf'
      let count = 1
      if (blob && pdf) count = Math.max(1, await pdfPageCount(blob).catch(() => 1))
      for (let filePage = 1; filePage <= count; filePage++) filePages.push({ docIndex, fileId, filePage, pdf })
    }
    filePages.forEach((p, i) => pages.push({ ...p, pageNo: i + 1, pageTotal: filePages.length }))
  }
  return pages
}

/** Blob of one page for display: images as stored, PDF pages rendered to JPEG. Throws when unreadable. */
async function loadPage(page: ViewerPage): Promise<Blob> {
  const blob = await getBlob(db, page.fileId)
  if (!blob) throw new Error(`file ${page.fileId} is missing`)
  return page.pdf ? renderPage(blob, page.filePage, PAGE_LONG_EDGE) : blob
}

type ImageState = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error' }

export interface DocumentViewerProps {
  /** The claim's documents in display order. */
  documents: DocumentRecord[]
  /** Document the viewer opens on, at its first page. */
  startId: string
  /** Called once when the viewer closes (Escape, close button, backdrop click). The parent unmounts the viewer. */
  onClose(): void
}

/**
 * Read-only viewer of a claim's document pages, in a native `<dialog>` opened with `showModal()`. Focus goes to
 * close on open and back to the element that was focused before on close.
 */
export function DocumentViewer({ documents, startId, onClose }: DocumentViewerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const doneRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const [pages, setPages] = useState<ViewerPage[] | null>(null)
  const [index, setIndex] = useState(0)
  const [image, setImage] = useState<ImageState>({ status: 'loading' })

  const documentsKey = documents.map((d) => `${d.id}:${d.fileIds.join(',')}`).join('|')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [])

  useEffect(() => {
    let alive = true
    setPages(null)
    void listPages(documents).then((list) => {
      if (!alive) return
      const start = list.findIndex((p) => documents[p.docIndex]?.id === startId)
      setIndex(Math.max(0, start))
      setPages(list)
    })
    return () => {
      alive = false
    }
    // `documents` is represented by `documentsKey`; the list is rebuilt only when its contents change.
  }, [documentsKey, startId])

  const current = pages?.[index]

  useEffect(() => {
    if (!current) return
    let alive = true
    let url: string | null = null
    setImage({ status: 'loading' })
    void loadPage(current)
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
    // Only a change of page loads an image; `current` is a function of `pages` and `index`.
  }, [pages, index])

  const total = pages?.length ?? 0
  const go = (delta: number) => setIndex((i) => Math.min(Math.max(0, i + delta), Math.max(0, total - 1)))

  const finish = () => {
    if (doneRef.current) return
    doneRef.current = true
    dialogRef.current?.close()
    openerRef.current?.focus()
    onCloseRef.current()
  }

  const shownDocIndex = current ? current.docIndex : Math.max(0, documents.findIndex((d) => d.id === startId))
  const doc = documents[shownDocIndex]
  const title = doc ? [categoryLabel(doc.category), doc.docDate ? formatDateVi(doc.docDate) : null].filter(Boolean).join(' · ') : ''

  let body
  if (pages === null || (current && image.status === 'loading')) {
    body = <p class="text-fluid-sm text-ink-muted">{t('documents.page.loading')}</p>
  } else if (!current || image.status === 'error') {
    body = <p class="px-gutter text-center text-fluid-sm text-ink-muted">{t('documents.viewer.unreadable')}</p>
  } else if (image.status === 'ready') {
    body = <img src={image.url} alt={t('documents.page.alt', { n: current.pageNo })} class="max-h-full max-w-full object-contain" />
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="document-viewer-title"
      onClose={finish}
      onCancel={(e) => {
        e.preventDefault()
        finish()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) finish()
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(-1)
        else if (e.key === 'ArrowRight') go(1)
      }}
      class="m-0 h-dvh max-h-none w-full max-w-none bg-surface p-0 text-ink inset-0 md:m-auto md:h-[min(90dvh,48rem)] md:max-h-[90dvh] md:w-[calc(100%-4rem)] md:max-w-3xl md:rounded-xl backdrop:bg-black/60"
    >
      <div class="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:h-[min(90dvh,48rem)]">
        <header class="flex items-start gap-2 border-b border-surface-2 px-gutter py-2">
          <div class="min-w-0 flex-1">
            <h2 id="document-viewer-title" class="truncate text-fluid-lg font-semibold">
              {title}
            </h2>
            {doc?.lowResolution ? (
              <span class="select-none rounded-md bg-surface px-2 py-0.5 text-fluid-sm text-amber-700 dark:text-amber-400">
                {t('documents.status.lowResolution')}
              </span>
            ) : null}
            {doc && doc.amount !== null ? <p class="text-fluid-sm text-ink-muted">{formatVnd(doc.amount)}</p> : null}
          </div>
          <IconButton icon="close" label={t('common.close')} data-autofocus onClick={finish} />
        </header>

        <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto p-gutter">{body}</div>

        <footer class="flex items-center justify-between gap-2 border-t border-surface-2 px-gutter py-1">
          <IconButton
            icon="chevron-left"
            label={t('documents.viewer.previous')}
            disabled={index <= 0 || !current}
            onClick={() => go(-1)}
          />
          <p aria-live="polite" class="text-fluid-sm text-ink-muted">
            {current
              ? t('documents.viewer.counter', {
                  n: current.pageNo,
                  total: current.pageTotal,
                  doc: current.docIndex + 1,
                  docs: documents.length,
                })
              : ''}
          </p>
          <IconButton
            icon="chevron-right"
            label={t('documents.viewer.next')}
            disabled={!current || index >= total - 1}
            onClick={() => go(1)}
          />
        </footer>
      </div>
    </dialog>
  )
}
