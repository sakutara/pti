import type { ClaimPatch } from '../../data/claims-repo'
import { updateClaim } from '../../data/claims-repo'
import { db } from '../../db/db'
import { submissionKind } from '../../domain/claim-status'
import type { Claim } from '../../domain/claim-types'
import { t } from '../../i18n'

/** Supplement text longer than this is sent by Gmail rather than pasted into the email body. */
const LONG_TEXT = 1000

export interface SupplementPanelProps {
  /** The claim with the pending answers applied. */
  claim: Pick<Claim, 'id' | 'status' | 'submittedAt' | 'rejectionReason' | 'supplementText'>
  /** False for a claim the user may not change: the text is shown read-only. */
  editable: boolean
  /** Passes the text to the wizard, so a build right after typing already sees it. */
  onChange(patch: ClaimPatch): void
}

/**
 * The top of the check step for a claim that was sent before (a supplement or a reapply): the rejection reason or the
 * PTI request, and the supplement text that goes with the email. The text is saved on blur.
 */
export function SupplementPanel({ claim, editable, onChange }: SupplementPanelProps) {
  if (submissionKind(claim) === 'first') return null

  const text = claim.supplementText ?? ''
  const reasonLabel = claim.status === 'need_info' ? t('claim.detail.request') : t('claim.detail.rejectReason')

  /** Saves the text when the field is left; a read-only field never writes. */
  async function save(value: string) {
    if (!editable) return
    await updateClaim(db, claim.id, { supplementText: value })
  }

  return (
    <div class="flex flex-col gap-4">
      {claim.rejectionReason !== null && (
        <div class="flex flex-col gap-1 rounded-xl bg-surface-2 p-4">
          <p class="text-fluid-sm font-medium text-ink-muted">{reasonLabel}</p>
          <p class="whitespace-pre-line text-fluid-base text-ink">{claim.rejectionReason}</p>
        </div>
      )}
      <div class="flex flex-col gap-1">
        <label for="supplement-text" class="text-fluid-sm text-ink-muted">
          {t('claim.supplement.label')}
        </label>
        <textarea
          id="supplement-text"
          rows={4}
          value={text}
          readOnly={!editable}
          aria-describedby={text.length > LONG_TEXT ? 'supplement-long-text' : undefined}
          onInput={(e) => onChange({ supplementText: e.currentTarget.value })}
          onBlur={(e) => void save(e.currentTarget.value)}
          class="rounded-lg bg-surface px-3 py-2 text-fluid-base text-ink focus-visible:outline-2 focus-visible:outline-accent"
        />
        {text.length > LONG_TEXT && (
          <p id="supplement-long-text" class="text-fluid-sm text-ink-muted">
            {t('claim.supplement.longText')}
          </p>
        )}
      </div>
    </div>
  )
}
