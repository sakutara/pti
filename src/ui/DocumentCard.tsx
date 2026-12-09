import { liveQuery } from 'dexie'
import { useEffect, useState } from 'preact/hooks'
import type { DocumentRecord } from '../domain/document-types'
import { getBlob } from '../data/files-repo'
import { db } from '../db/db'
import { t } from '../i18n'
import { formatDateVi } from '../lib/format-date'
import { formatVnd } from '../lib/money'

/**
 * Reads through Dexie liveQuery so the value follows every write to the tables it reads, including the OCR queue's
 * results. `undefined` while the first read is pending.
 */
export function useLive<T>(read: () => Promise<T>, deps: unknown[]): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined)
  useEffect(() => {
    const sub = liveQuery(read).subscribe({ next: (v) => setValue(v), error: () => {} })
    return () => sub.unsubscribe()
    // The caller lists what changes the query; `read` always reads the latest values through its closure.
  }, deps)
  return value
}

/**
 * Object URL of a stored file for display. A PDF shows its first page rendered at `longEdge`. The URL is revoked
 * when the file changes or the component unmounts.
 */
export function useFilePreview(fileId: string | undefined, longEdge: number): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (!fileId) return
    let alive = true
    let created: string | null = null
    void loadPreview(fileId, longEdge)
      .then((blob) => {
        if (!alive || !blob) return
        created = URL.createObjectURL(blob)
        setUrl(created)
      })
      .catch(() => {})
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
    }
  }, [fileId, longEdge])
  return url
}

async function loadPreview(fileId: string, longEdge: number): Promise<Blob | undefined> {
  const blob = await getBlob(db, fileId)
  if (!blob || blob.type !== 'application/pdf') return blob
  // pdf.js is loaded only when a PDF is shown, keeping the main bundle small.
  const { renderPage } = await import('../lib/pdf-read')
  return renderPage(blob, 1, longEdge)
}

export const categoryLabel = (category: DocumentRecord['category']) => t(`documents.category.${category}`)

/** Accessible name of a card: category, date and amount, so cards can be told apart. */
export function documentName(doc: DocumentRecord): string {
  const parts = [categoryLabel(doc.category)]
  if (doc.docDate) parts.push(formatDateVi(doc.docDate))
  if (doc.amount !== null) parts.push(formatVnd(doc.amount))
  return parts.join(', ')
}
