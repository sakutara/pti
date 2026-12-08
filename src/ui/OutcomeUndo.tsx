import { useEffect, useRef, useState } from 'preact/hooks'
import { undoOutcome } from '../data/claims-repo'
import { db } from '../db/db'
import { undoTarget } from '../domain/claim-status'
import type { Claim, ClaimEvent } from '../domain/claim-types'
import { t } from '../i18n'
import { IconButton } from './IconButton'

export interface OutcomeUndoProps {
  claim: Claim
  /** Live events of the claim, oldest first; undefined while they load. */
  events: ClaimEvent[] | undefined
}

/**
 * "Sửa kết quả": undoes the latest recorded outcome after an inline confirmation. Shown only when undoTarget finds an
 * outcome to undo. After a successful undo the focus goes to the outcome status select, or to the heading when the
 * restored status has no outcome form. Mount it once per claim; it keeps its focus logic across status changes.
 */
export function OutcomeUndo({ claim, events }: OutcomeUndoProps) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set when an undo starts, so the focus move is armed before the live status changes.
  const pendingFocus = useRef(false)
  const undo = events ? undoTarget(claim.status, events) : null

  useEffect(() => {
    if (confirming) document.getElementById('claim-undo-yes')?.focus()
  }, [confirming])

  useEffect(() => {
    if (!pendingFocus.current) return
    pendingFocus.current = false
    const target = document.getElementById('outcome-status') ?? document.getElementById('claim-detail-title')
    target?.focus()
  }, [claim.status])

  async function onUndo() {
    if (busy) return
    setBusy(true)
    setError(null)
    pendingFocus.current = true
    try {
      const result = await undoOutcome(db, claim.id)
      setConfirming(false)
      if (!result.ok) {
        pendingFocus.current = false
        setError(Object.values(result.errors).map((code) => t(code)).join(' '))
      }
    } finally {
      setBusy(false)
    }
  }

  function onCancel() {
    setConfirming(false)
    document.getElementById('claim-undo-action')?.focus()
  }

  if (!undo || claim.archivedAt !== null) return null
  return (
    <div class="flex flex-col gap-2">
      <div>
        <IconButton
          id="claim-undo-action"
          icon="undo"
          label={t('claim.undo.action')}
          showLabel
          disabled={busy}
          onClick={() => setConfirming(true)}
        />
      </div>

      {confirming && (
        <div role="group" aria-label={t('claim.undo.action')} class="flex flex-col gap-2 rounded-xl bg-surface-2 p-4">
          <p class="text-fluid-sm text-ink">
            {t('claim.undo.confirm', {
              current: t(`claim.status.${claim.status}`),
              previous: t(`claim.status.${undo.previous}`),
            })}
          </p>
          <div class="flex flex-wrap gap-2">
            <IconButton
              id="claim-undo-yes"
              icon="undo"
              label={t('claim.undo.yes')}
              showLabel
              variant="primary"
              disabled={busy}
              onClick={() => void onUndo()}
            />
            <IconButton icon="close" label={t('common.cancel')} showLabel disabled={busy} onClick={onCancel} />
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
