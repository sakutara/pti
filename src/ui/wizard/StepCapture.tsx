import { isCardExpired } from '../../domain/card-expiry'
import { useRef, useState } from 'preact/hooks'
import { addClaimFiles, createDraft } from '../../data/claims-repo'
import { startOcrQueue } from '../../data/ocr-queue'
import { db } from '../../db/db'
import type { Claim } from '../../domain/claim-types'
import type { Person } from '../../domain/types'
import { t } from '../../i18n'
import { todayIso } from '../../lib/dates'
import { navigate, replacePath } from '../../router'
import { IconButton } from '../IconButton'
import { ClaimPages } from './ClaimPages'
import { StepPerson } from './StepPerson'

export interface StepCaptureProps {
  /** The draft, once the first page has created it. */
  claim: Claim | null
  persons: readonly Person[]
  /** The person the claim is for: the picked one before the draft exists, the claim's afterwards. */
  personId: string | null
  onPersonChange(personId: string): void
  /** True when the pages may not change (the claim is past the documents stage). */
  readOnly: boolean
  /** Called with the new draft's id, before the route changes to it. */
  onCreated(claimId: string): void
  /** Called before any write; the wizard moves a ready claim back to draft here. */
  onBeforeEdit(): Promise<void>
  /** The outcome of the last add, shown as status lines. */
  onNotice(lines: string[]): void
}

const message = (errors: Record<string, string>) => Object.values(errors).map((code) => t(code))

/**
 * Step 1: capture the pages. The first page creates the draft for the chosen person and the route moves to its edit
 * page; every page is added as a document of category 'other' waiting to be read, then the reading queue starts.
 */
export function StepCapture({
  claim,
  persons,
  personId,
  onPersonChange,
  readOnly,
  onCreated,
  onBeforeEdit,
  onNotice,
}: StepCaptureProps) {
  const captureRef = useRef<HTMLInputElement>(null)
  const pickRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  /** Adds photos or PDFs as pages of the claim, creating the draft first when there is none. */
  async function addFromDevice(input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length === 0 || personId === null) return
    setBusy(true)
    try {
      await onBeforeEdit()
      let claimId = claim?.id ?? null
      if (claimId === null) {
        const created = await createDraft(db, { personId, type: 'outpatient' }, todayIso())
        if (!created.ok) {
          setErrors(message(created.errors))
          return
        }
        claimId = created.claim.id
      }

      const result = await addClaimFiles(db, claimId, files, { category: 'other', read: true })
      if (result.ok) {
        const notes = [
          ...(result.added.length > 0 ? [t('documents.add.done', { count: result.added.length })] : []),
          ...result.failed.map((f) => t(f.code, { name: f.name })),
          ...result.duplicates.map((name) => t('documents.add.duplicate', { name })),
          ...result.lowResolution.map((name) => t('documents.add.lowResolution', { name })),
        ]
        onNotice(notes)
        if (result.added.length > 0) {
          setErrors([])
          void startOcrQueue()
        }
      } else {
        setErrors(message(result.errors))
      }
      if (claim === null) {
        onCreated(claimId)
        replacePath(`/claims/${claimId}/edit`)
      }
    } finally {
      setBusy(false)
    }
  }

  // Only a new claim is blocked; pages can still be added to a claim that already exists.
  const selected = persons.find((p) => p.id === personId)
  const cardExpired = claim === null && selected !== undefined && isCardExpired(selected, todayIso())
  const disabled = busy || personId === null || readOnly || cardExpired
  return (
    <section aria-labelledby="claim-capture-title" class="flex flex-col gap-4">
      <h2 id="claim-capture-title" class="text-fluid-lg font-semibold text-ink">
        {t('claim.capture.title')}
      </h2>
      <p class="text-fluid-sm text-ink-muted">{t('claim.capture.hint')}</p>
      <StepPerson persons={persons} selectedId={personId} readOnly={claim !== null} onSelect={onPersonChange} />
      {cardExpired && (
        <div role="alert" class="flex flex-col items-start gap-2 rounded-xl bg-surface-2 p-3">
          <p class="text-fluid-sm text-red-600 dark:text-red-400">{t('error.cardExpired')}</p>
          <IconButton
            icon="card"
            label={t('cardExpiry.update')}
            showLabel
            variant="primary"
            onClick={() => navigate(`/account/person/${selected.id}`)}
          />
        </div>
      )}
      {!readOnly && (
        <div class="flex flex-wrap gap-2">
          <IconButton
            icon="camera"
            label={t('claim.capture.camera')}
            showLabel
            variant="primary"
            disabled={disabled}
            class="disabled:opacity-40"
            onClick={() => captureRef.current?.click()}
          />
          <IconButton
            icon="image-pick"
            label={t('claim.capture.pick')}
            showLabel
            disabled={disabled}
            class="disabled:opacity-40"
            onClick={() => pickRef.current?.click()}
          />
        </div>
      )}
      {!readOnly && (
        <>
          <input
            ref={captureRef}
            type="file"
            accept="image/*"
            capture="environment"
            class="hidden"
            data-testid="claim-capture"
            onChange={(e) => void addFromDevice(e.currentTarget)}
          />
          <input
            ref={pickRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            class="hidden"
            data-testid="claim-pick"
            onChange={(e) => void addFromDevice(e.currentTarget)}
          />
        </>
      )}
      {errors.length > 0 && (
        <div role="alert" class="flex flex-col gap-1 text-fluid-sm text-red-600 dark:text-red-400">
          {errors.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {claim && <ClaimPages claimId={claim.id} readOnly={readOnly} allowCategory={false} onBeforeEdit={onBeforeEdit} />}
    </section>
  )
}
