import { useEffect, useRef, useState } from 'preact/hooks'
import { prepareClaim, readingProgress } from '../../data/claim-prepare'
import { updateClaim } from '../../data/claims-repo'
import { initOcrModel, OCR_MODEL_BYTES, ocrModel } from '../../data/ocr-model'
import { startOcrQueue } from '../../data/ocr-queue'
import { db } from '../../db/db'
import type { Claim } from '../../domain/claim-types'
import type { Facility } from '../../domain/facilities-schema'
import { t } from '../../i18n'
import { todayIso } from '../../lib/dates'
import { IconButton } from '../IconButton'
import { OcrModelBanner } from '../OcrModelBanner'

/** How often the reading progress is read while the step is open. */
export const PROGRESS_POLL_MS = 1000

export interface StepReadingProps {
  claim: Claim
  facilities: readonly Facility[]
  /** Full access only: the claim is filled from the pages. A supplement keeps the answers the user has typed. */
  canFill: boolean
  /** Called when the check step should open: every page is read (and the claim filled, if allowed), or the user skipped. */
  onDone(): void
}

/**
 * Step 2: the pages are read on the device. Shows the progress and, while the model is not downloaded, the offer to
 * download it. When the last page is read the claim is filled from the pages (when `canFill`); skipping fills nothing.
 */
export function StepReading({ claim, facilities, canFill, onDone }: StepReadingProps) {
  const [progress, setProgress] = useState({ total: 0, pending: 0 })
  const model = ocrModel.value
  const ready = model.state === 'ready'
  const prepared = useRef(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  useEffect(() => {
    void initOcrModel()
  }, [])

  useEffect(() => {
    if (ready) void startOcrQueue()
  }, [ready])

  useEffect(() => {
    let alive = true
    const check = async () => {
      const next = await readingProgress(db, claim.id)
      if (!alive) return
      setProgress(next)
      if (next.total > 0 && next.pending === 0 && !prepared.current) {
        prepared.current = true
        if (canFill) await prepareClaim(db, claim.id, facilities, todayIso())
        if (alive) doneRef.current()
      }
    }
    void check()
    const timer = setInterval(() => void check(), PROGRESS_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [claim.id, facilities, canFill])

  const done = progress.total - progress.pending
  const [skipError, setSkipError] = useState<string | null>(null)
  const skip = async () => {
    const saved = await updateClaim(db, claim.id, { wizardStep: 2 })
    if (!saved.ok) {
      setSkipError(Object.values(saved.errors).map((code) => t(code)).join(' '))
      return
    }
    setSkipError(null)
    doneRef.current()
  }

  return (
    <section aria-labelledby="claim-step-reading" class="flex flex-col gap-4">
      <h2 id="claim-step-reading" class="text-fluid-lg font-semibold text-ink">
        {t('claim.reading.title')}
      </h2>
      <p class="text-fluid-base text-ink-muted">{t('claim.reading.hint')}</p>
      <div class="flex flex-col gap-2">
        <p role="status" class="text-fluid-base font-medium text-ink">
          {t('claim.reading.progress', { done, total: progress.total })}
        </p>
        <progress class="h-3 w-full" max={Math.max(progress.total, 1)} value={done} aria-label={t('claim.reading.title')} />
      </div>
      {!ready && (
        <OcrModelBanner
          pendingCount={progress.pending}
          offer={t('claim.reading.modelOffer', { mb: Math.round(OCR_MODEL_BYTES / 1_000_000) })}
        />
      )}
      <div>
        <IconButton icon="chevron-right" label={t('claim.reading.skip')} showLabel onClick={() => void skip()} />
      </div>
      {skipError !== null && (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {skipError}
        </p>
      )}
    </section>
  )
}
