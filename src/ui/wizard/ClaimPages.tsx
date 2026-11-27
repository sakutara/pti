import { useState } from 'preact/hooks'
import { detachDocuments, listClaimDocuments } from '../../data/claims-repo'
import { softDelete, updateDocument } from '../../data/documents-repo'
import { db } from '../../db/db'
import { DOC_CATEGORIES, type DocCategory, type DocumentRecord } from '../../domain/document-types'
import { t } from '../../i18n'
import { categoryLabel, documentName, useFilePreview, useLive } from '../DocumentCard'
import { IconButton } from '../IconButton'

export interface ClaimPagesProps {
  claimId: string
  /** Pages cannot be removed or re-categorised while true. */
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
  onRemove(doc: DocumentRecord): void
  onCategory(doc: DocumentRecord, category: DocCategory): void
}

/** One page of the claim: thumbnail, reading status, category and a remove button. */
function PageCard({ doc, readOnly, allowCategory, onRemove, onCategory }: PageCardProps) {
  const thumb = useFilePreview(doc.fileIds[0], 240)
  const name = documentName(doc)
  const status = pageStatus(doc)
  return (
    <li class="flex flex-col gap-2 rounded-xl bg-surface-2 p-2">
      <span class="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg bg-surface">
        {thumb ? <img src={thumb} alt="" class="size-full object-cover" /> : null}
      </span>
      {status && <span class="px-1 text-xs text-ink-muted">{status}</span>}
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
      {!readOnly && (
        <IconButton
          icon="trash"
          label={t('claim.pages.remove', { name })}
          variant="danger"
          class="self-end"
          onClick={() => onRemove(doc)}
        />
      )}
    </li>
  )
}

/**
 * The pages of the claim as cards. Removing a page detaches it and deletes it; with `allowCategory` each page can be
 * given another category. Live: a page the reading queue finishes shows its new status at once.
 */
export function ClaimPages({ claimId, readOnly, allowCategory, onBeforeEdit }: ClaimPagesProps) {
  const docs = useLive<DocumentRecord[]>(() => listClaimDocuments(db, claimId), [claimId]) ?? []
  const [errors, setErrors] = useState<string[]>([])
  const before = onBeforeEdit ?? (async () => {})

  async function remove(doc: DocumentRecord) {
    await before()
    const detached = await detachDocuments(db, claimId, [doc.id])
    if (!detached.ok) {
      setErrors(Object.values(detached.errors).map((code) => t(code)))
      return
    }
    const deleted = await softDelete(db, doc.id)
    setErrors(deleted.ok ? [] : Object.values(deleted.errors).map((code) => t(code)))
  }

  async function changeCategory(doc: DocumentRecord, category: DocCategory) {
    await before()
    const outcome = await updateDocument(db, doc.id, { category })
    setErrors(outcome.ok ? [] : Object.values(outcome.errors).map((code) => t(code)))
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
              onRemove={(d) => void remove(d)}
              onCategory={(d, category) => void changeCategory(d, category)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
