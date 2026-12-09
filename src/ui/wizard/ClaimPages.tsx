import { useState } from 'preact/hooks'
import { listClaimDocuments, removeClaimDocuments } from '../../data/claims-repo'
import { requestOcr, updateDocument } from '../../data/documents-repo'
import { startOcrQueue } from '../../data/ocr-queue'
import { db } from '../../db/db'
import { DOC_CATEGORIES, type DocCategory, type DocumentRecord } from '../../domain/document-types'
import { t } from '../../i18n'
import { categoryLabel, documentName, useFilePreview, useLive } from '../DocumentCard'
import { ConfirmRemove } from '../ConfirmRemove'
import { DocumentViewer } from '../DocumentViewer'
import { IconButton } from '../IconButton'

export interface ClaimPagesProps {
  claimId: string
  /** Pages cannot be removed, re-read or re-categorised while true. */
  readOnly: boolean
  /** Shows a category select for each page (the check step). */
  allowCategory: boolean
  /** Called before any write; the wizard moves a ready claim back to draft here. */
  onBeforeEdit?(): Promise<void>
}

const CONTROL =
  'min-h-11 min-w-0 rounded-xl border border-surface-2 bg-surface px-3 text-fluid-sm text-ink disabled:opacity-70'

const pageStatus = (doc: DocumentRecord): string | null => {
  if (doc.ocrStatus === 'pending') return t('claim.pages.pending')
  if (doc.ocrStatus === 'failed') return t('claim.pages.failed')
  return null
}

interface PageCardProps {
  doc: DocumentRecord
  readOnly: boolean
  allowCategory: boolean
  busy: boolean
  onView(doc: DocumentRecord): void
  onRemove(doc: DocumentRecord): Promise<void>
  onReread(doc: DocumentRecord): void
  onCategory(doc: DocumentRecord, category: DocCategory): void
}

/** One page of the claim: thumbnail (opens the viewer), reading status, category, re-read and remove. */
function PageCard({ doc, readOnly, allowCategory, busy, onView, onRemove, onReread, onCategory }: PageCardProps) {
  const thumb = useFilePreview(doc.fileIds[0], 240)
  const name = documentName(doc)
  const status = pageStatus(doc)
  return (
    <li class="flex flex-col gap-2 rounded-xl bg-surface-2 p-2">
      <button
        type="button"
        aria-label={t('documents.viewer.open', { name })}
        onClick={() => onView(doc)}
        class="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg bg-surface"
      >
        {thumb ? <img src={thumb} alt="" class="size-full object-cover" /> : null}
      </button>
      {status && <span class="px-1 text-xs text-ink-muted">{status}</span>}
      {doc.lowResolution && (
        <span class="w-fit select-none rounded-md bg-surface px-2 py-0.5 text-fluid-sm text-amber-700 dark:text-amber-400">
          {t('documents.status.lowResolution')}
        </span>
      )}
      {allowCategory && (
        <select
          aria-label={t('claim.pages.category', { name })}
          value={doc.category}
          disabled={readOnly}
          onChange={(e) => onCategory(doc, e.currentTarget.value as DocCategory)}
          class={CONTROL}
        >
          {DOC_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {categoryLabel(category)}
            </option>
          ))}
        </select>
      )}
      {!readOnly && doc.ocrStatus === 'failed' && (
        <div>
          <IconButton
            icon="ocr-run"
            label={t('documents.ocr.read')}
            showLabel
            disabled={busy}
            onClick={() => onReread(doc)}
          />
        </div>
      )}
      {!readOnly && (
        <ConfirmRemove
          label={t('claim.pages.remove', { name })}
          question={t('claim.pages.removeConfirm')}
          busy={busy}
          onConfirm={() => onRemove(doc)}
          class="self-end"
        />
      )}
    </li>
  )
}

/**
 * The pages of the claim as cards. Removing a page asks for confirmation, then removes it from the claim and deletes
 * its file; with `allowCategory` each page can be given another category. A failed reading can be read again. Tapping
 * a page opens the viewer on the claim's pages. Live: a page the reading queue finishes shows its new status at once.
 */
export function ClaimPages({ claimId, readOnly, allowCategory, onBeforeEdit }: ClaimPagesProps) {
  const docs = useLive<DocumentRecord[]>(() => listClaimDocuments(db, claimId), [claimId]) ?? []
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const before = onBeforeEdit ?? (async () => {})

  function report(errs: Record<string, string>) {
    setErrors(Object.values(errs).map((code) => t(code)))
  }

  async function remove(doc: DocumentRecord) {
    setBusy(true)
    try {
      await before()
      const removed = await removeClaimDocuments(db, claimId, [doc.id])
      if (removed.ok) setErrors([])
      else report(removed.errors)
    } finally {
      setBusy(false)
    }
  }

  async function reread(doc: DocumentRecord) {
    setBusy(true)
    try {
      await before()
      const outcome = await requestOcr(db, doc.id)
      if (outcome.ok) {
        setErrors([])
        void startOcrQueue()
      } else report(outcome.errors)
    } finally {
      setBusy(false)
    }
  }

  async function changeCategory(doc: DocumentRecord, category: DocCategory) {
    await before()
    const outcome = await updateDocument(db, doc.id, { category })
    if (outcome.ok) setErrors([])
    else report(outcome.errors)
  }

  return (
    <div class="flex flex-col gap-3">
      {errors.length > 0 && (
        <div role="alert" class="flex flex-col gap-1 text-fluid-sm text-red-600 dark:text-red-400">
          {errors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}
      {docs.length === 0 ? (
        <p class="text-fluid-sm text-ink-muted">{t('claim.pages.empty')}</p>
      ) : (
        <ul class="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 lg:grid-cols-4">
          {docs.map((doc) => (
            <PageCard
              key={doc.id}
              doc={doc}
              readOnly={readOnly}
              allowCategory={allowCategory}
              busy={busy}
              onView={(d) => setViewing(d.id)}
              onRemove={remove}
              onReread={(d) => void reread(d)}
              onCategory={(d, category) => void changeCategory(d, category)}
            />
          ))}
        </ul>
      )}
      {viewing !== null && (
        <DocumentViewer documents={docs} startId={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  )
}
