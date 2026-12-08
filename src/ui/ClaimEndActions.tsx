import { useEffect, useState } from 'preact/hooks'
import { archiveClaim, deleteCompletedClaim } from '../data/claims-repo'
import { db } from '../db/db'
import { isCompleted } from '../domain/claim-status'
import type { Claim } from '../domain/claim-types'
import { t } from '../i18n'
import { navigate } from '../router'
import { IconButton } from './IconButton'

/** Size for people: MB from 1 MB up (decimal comma), KB below. */
export function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1).replace('.', ',')} MB` : `${Math.round(bytes / 1024)} KB`
}

export interface ClaimEndActionsProps {
  claim: Claim
  /** Live documents and bytes the claim holds (claimStorage); undefined while it loads. */
  storage: { documents: number; bytes: number } | undefined
}

type Confirming = 'archive' | 'delete' | null

const OPENER = { archive: 'claim-end-archive', delete: 'claim-end-delete' } as const

/**
 * End actions of a completed claim (paid or rejected): "Lưu trữ hồ sơ" and "Xóa hồ sơ", each behind an inline
 * confirmation. Nothing is written before the confirm button. Cancel returns focus to the opener; a successful archive
 * moves focus to the detail title; a successful delete goes to `#/claims`. Renders nothing for other statuses.
 */
export function ClaimEndActions({ claim, storage }: ClaimEndActionsProps) {
  const [confirming, setConfirming] = useState<Confirming>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (confirming) document.getElementById(`claim-end-${confirming}-yes`)?.focus()
  }, [confirming])

  if (!isCompleted(claim)) return null

  const archived = claim.archivedAt !== null
  const rejected = claim.status === 'rejected'
  const count = storage?.documents ?? 0
  const size = formatSize(storage?.bytes ?? 0)

  function fail(result: { errors: Record<string, string> }, opener: Confirming) {
    setConfirming(null)
    setError(Object.values(result.errors).map((code) => t(code)).join(' '))
    if (opener) document.getElementById(OPENER[opener])?.focus()
  }

  async function onArchive() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await archiveClaim(db, claim.id)
      if (result.ok) {
        setConfirming(null)
        document.getElementById('claim-detail-title')?.focus()
        return
      }
      fail(result, 'archive')
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await deleteCompletedClaim(db, claim.id)
      if (result.ok) {
        navigate('/claims')
        return
      }
      fail(result, 'delete')
    } finally {
      setBusy(false)
    }
  }

  function onCancel(opener: 'archive' | 'delete') {
    setConfirming(null)
    document.getElementById(OPENER[opener])?.focus()
  }

  return (
    <div class="flex flex-col gap-2">
      <div class="flex flex-wrap gap-2">
        {!archived && (
          <IconButton
            id={OPENER.archive}
            icon="archive"
            label={t('claim.end.archive')}
            showLabel
            onClick={() => setConfirming('archive')}
          />
        )}
        <IconButton
          id={OPENER.delete}
          icon="trash"
          label={t('claim.end.delete')}
          showLabel
          variant="danger"
          onClick={() => setConfirming('delete')}
        />
      </div>

      {confirming === 'archive' && (
        <div role="group" aria-label={t('claim.end.archive')} class="flex flex-col gap-2 rounded-xl bg-surface-2 p-4">
          <p class="text-fluid-sm text-ink">{storage ? t('claim.end.archiveConfirm', { count, size }) : t('common.loading')}</p>
          {rejected && <p class="text-fluid-sm text-ink">{t('claim.end.rejectedNote')}</p>}
          <div class="flex flex-wrap gap-2">
            <IconButton
              id="claim-end-archive-yes"
              icon="archive"
              label={t('claim.end.archiveYes')}
              showLabel
              variant="primary"
              disabled={busy}
              onClick={() => void onArchive()}
            />
            <IconButton icon="close" label={t('common.cancel')} showLabel disabled={busy} onClick={() => onCancel('archive')} />
          </div>
        </div>
      )}

      {confirming === 'delete' && (
        <div role="group" aria-label={t('claim.end.delete')} class="flex flex-col gap-2 rounded-xl bg-surface-2 p-4">
          <p class="text-fluid-sm text-ink">{storage ? t('claim.end.deleteConfirm', { count, size }) : t('common.loading')}</p>
          {rejected && <p class="text-fluid-sm text-ink">{t('claim.end.rejectedNote')}</p>}
          <div class="flex flex-wrap gap-2">
            <IconButton
              id="claim-end-delete-yes"
              icon="trash"
              label={t('claim.end.deleteYes')}
              showLabel
              variant="danger"
              disabled={busy}
              onClick={() => void onDelete()}
            />
            <IconButton icon="close" label={t('common.cancel')} showLabel disabled={busy} onClick={() => onCancel('delete')} />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
