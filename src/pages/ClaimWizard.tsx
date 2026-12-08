import { useEffect, useState } from 'preact/hooks'
import { accountState } from '../data/account-state'
import { loadDataset, loadManifest } from '../data/datasets'
import { getClaim, listClaimDocuments, setStatus, updateClaim, type ClaimPatch } from '../data/claims-repo'
import { listPersons } from '../data/persons-repo'
import { db } from '../db/db'
import { pickPolicyYear } from '../domain/benefits'
import { parseBenefits, type BenefitsDataset, type Result } from '../domain/benefits-schema'
import type { Claim, ClaimStatus, WizardStep } from '../domain/claim-types'
import type { DocumentRecord } from '../domain/document-types'
import { parseFacilities, type Facility } from '../domain/facilities-schema'
import { parseAdministrator, parseClaimRequirements, type AdministratorConfig, type ClaimRequirements } from '../domain/requirements-schema'
import type { Account, Person } from '../domain/types'
import { t } from '../i18n'
import { todayIso } from '../lib/dates'
import { route } from '../router'
import { ChecksPanel } from '../ui/ChecksPanel'
import { useLive } from '../ui/DocumentCard'
import { IconButton } from '../ui/IconButton'
import { StepCapture } from '../ui/wizard/StepCapture'
import { StepCheck } from '../ui/wizard/StepCheck'
import { StepReading } from '../ui/wizard/StepReading'

/** Wizard steps in order: capture the pages, read them, check and send. */
export const STEP_COUNT = 3
const LAST_STEP = STEP_COUNT - 1
const STEP_NAMES = ['claim.step.capture', 'claim.step.reading', 'claim.step.check'] as const

/** Pending answers of the check step are saved this long after the last change. */
export const AUTOSAVE_MS = 500

/** Everything the wizard reads from the bundled datasets. */
export interface ClaimDatasets {
  requirements: ClaimRequirements
  administrator: AdministratorConfig
  facilities: Facility[]
  benefits: BenefitsDataset[]
}

/**
 * Reads the manifest, then every dataset the wizard needs. The administrator is the one of the account. Any failure
 * fails the whole load.
 */
export async function loadClaimDatasets(administratorId: string): Promise<Result<ClaimDatasets>> {
  const manifest = await loadManifest()
  if (!manifest.ok) return manifest
  const { datasets } = manifest.data
  const requirementsFile = datasets.claimRequirements?.files[0]
  const facilitiesFile = datasets.facilities?.files[0]
  const adminFile = datasets.administrators?.files.find((f) => f.endsWith(`${administratorId}.json`))
  if (!requirementsFile || !facilitiesFile || !adminFile || !datasets.benefits) {
    return { ok: false, error: 'manifest thiếu dữ liệu hồ sơ' }
  }

  const requirements = await loadDataset(requirementsFile, parseClaimRequirements)
  if (!requirements.ok) return requirements
  const administrator = await loadDataset(adminFile, parseAdministrator)
  if (!administrator.ok) return administrator
  const facilities = await loadDataset(facilitiesFile, parseFacilities)
  if (!facilities.ok) return facilities
  const benefits: BenefitsDataset[] = []
  for (const file of datasets.benefits.files) {
    const loaded = await loadDataset(file, parseBenefits)
    if (!loaded.ok) return loaded
    benefits.push(loaded.data)
  }
  return {
    ok: true,
    data: {
      requirements: requirements.data,
      administrator: administrator.data,
      facilities: facilities.data.facilities,
      benefits,
    },
  }
}

/**
 * How much of the claim the user may change. draft and ready: everything (a ready claim goes back to draft on the first
 * change); need_info: a supplement (the fields except the type, and the photos), the status stays; submitted and later:
 * nothing.
 */
export type Access = 'full' | 'supplement' | 'none'

export function accessOf(status: ClaimStatus | undefined): Access {
  if (status === undefined || status === 'draft' || status === 'ready') return 'full'
  if (status === 'need_info') return 'supplement'
  return 'none'
}

/**
 * Whether a step may be changed under the given access. Under supplement access the capture step (0) and the document
 * parts of the check step may change; the fields of the check step follow `fieldsEditable`, the type needs full access.
 */
export const stepWritable = (access: Access, step: number): boolean =>
  access === 'full' || (access === 'supplement' && step === 0)

/** True when the patch changes a value of the claim. Moving the wizard step alone is not an edit. */
export function changesClaim(claim: Claim, patch: ClaimPatch): boolean {
  return (Object.keys(patch) as (keyof ClaimPatch)[]).some(
    (key) => key !== 'wizardStep' && JSON.stringify(claim[key]) !== JSON.stringify(patch[key]),
  )
}

const errorLines = (errors: Record<string, string>): string[] => Object.values(errors).map((code) => t(code))

/**
 * The claim wizard, for `#/claims/new` (no draft yet) and `#/claims/:id/edit`. Capture creates the draft from its first
 * page; reading fills the claim; the check step saves its answers as the user types (after AUTOSAVE_MS) and when the
 * user leaves it.
 */
export function ClaimWizard() {
  const id = route.value.params.id ?? null
  const account = accountState.value.status === 'ready' ? accountState.value.account : null

  const [datasets, setDatasets] = useState<ClaimDatasets | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  // The step is the claim's saved step until the user moves; a move only sets the step of this route.
  const [moved, setMoved] = useState<{ id: string | null; step: number } | null>(null)
  // Pending answers are keyed by route and step, so they can never leak into another step.
  const [edits, setEdits] = useState<{ key: string; patch: ClaimPatch }>({ key: '', patch: {} })
  const [errors, setErrors] = useState<string[]>([])
  const [notices, setNotices] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [pickedPersonId, setPickedPersonId] = useState<string | null>(null)
  // Bumped when the check step changes the claim or its files (re-reading, build, send), so the reads below run again.
  const [revision, setRevision] = useState(0)

  // The read is tagged with the id it was made for, so a value from the previous route counts as still loading.
  const loaded = useLive<{ id: string | null; claim: Claim | null }>(
    () => (id === null ? Promise.resolve({ id, claim: null }) : getClaim(db, id).then((c) => ({ id, claim: c ?? null }))),
    [id, revision],
  )
  const claim: Claim | null | undefined = loaded && loaded.id === id ? loaded.claim : undefined
  const persons = useLive<Person[]>(() => (account ? listPersons(db, account.id) : Promise.resolve([])), [account?.id])
  const documents = useLive<DocumentRecord[]>(() => (id ? listClaimDocuments(db, id) : Promise.resolve([])), [id, revision])

  const administratorId = account?.administrator
  useEffect(() => {
    if (administratorId === undefined) return
    let alive = true
    void loadClaimDatasets(administratorId).then((loaded) => {
      if (!alive) return
      if (loaded.ok) setDatasets(loaded.data)
      else setLoadFailed(true)
    })
    return () => {
      alive = false
    }
  }, [administratorId])

  // Steps 0-1 are the capture and reading steps; every later saved step (old wizards had six) opens the check step.
  const stored = moved !== null && moved.id === id ? moved.step : (claim?.wizardStep ?? 0)
  const step = claim ? Math.min(stored, LAST_STEP) : 0
  const stepKey = `${id ?? ''}:${step}`
  const pending: ClaimPatch = edits.key === stepKey ? edits.patch : {}
  const access = accessOf(claim?.status)
  const setStep = (next: number) => {
    setMoved({ id, step: next })
    setEdits({ key: '', patch: {} })
    setErrors([])
    setNotices([])
  }

  /** A ready claim goes back to draft when it is changed; a claim in any other status is left alone. */
  async function reopenIfReady(): Promise<void> {
    if (id === null) return
    const latest = await db.claims.get(id)
    if (latest?.status === 'ready') await setStatus(db, id, 'draft')
  }

  /** Saves a patch to the saved claim. Returns false (and shows the errors) when the repo refuses it. */
  async function save(patch: ClaimPatch): Promise<boolean> {
    if (!claim || id === null) return false
    const outcome = await updateClaim(db, id, patch)
    if (!outcome.ok) {
      setErrors(errorLines(outcome.errors))
      return false
    }
    setErrors([])
    if (changesClaim(claim, patch)) await reopenIfReady()
    return true
  }

  // Autosave: the answers of the check step are written AUTOSAVE_MS after the last change. Leaving the step, or
  // unmounting, cancels the timer; goTo saves what is pending first.
  useEffect(() => {
    if (edits.key === '' || Object.keys(edits.patch).length === 0 || !claim || accessOf(claim.status) === 'none') return
    const timer = window.setTimeout(() => void save(edits.patch), AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
    // `save` reads the latest claim through this render; the timer is keyed by the edits themselves.
  }, [edits])

  if (id !== null && claim === undefined) return <p class="py-4 text-fluid-base text-ink-muted">{t('common.loading')}</p>
  if (id !== null && claim === null) return <p class="py-4 text-fluid-base text-ink-muted">{t('claim.notFound')}</p>
  if (loadFailed) return <p class="py-4 text-fluid-base text-red-600 dark:text-red-400">{t('facilities.error')}</p>
  if (!account || !datasets) return <p class="py-4 text-fluid-base text-ink-muted">{t('common.loading')}</p>

  const data: ClaimDatasets = datasets
  const ready: Account = account
  const personList = persons ?? []
  const docs = documents ?? []
  // Supplement access edits the treatment fields but not the claim type, and never re-reads the pages into the fields.
  const typeEditable = access === 'full'
  const fieldsEditable = access !== 'none'
  const documentsEditable = stepWritable(access, 0)
  const view: Claim | null = claim ? ({ ...claim, ...pending } as Claim) : null
  const person = view ? (personList.find((p) => p.id === view.personId) ?? null) : null
  const holderId = personList.find((p) => p.role === 'holder' && p.deleted === 0)?.id ?? null
  const facility = view?.facilityId ? (data.facilities.find((f) => f.id === view.facilityId) ?? null) : null
  const benefits = view ? pickPolicyYear(data.benefits, view.treatmentDate) : null

  const change = (patch: ClaimPatch) =>
    setEdits((current) => ({ key: stepKey, patch: { ...(current.key === stepKey ? current.patch : {}), ...patch } }))

  /** Moves to another step. A claim saves the pending answers with the step; a claim that takes no changes is not written. */
  async function goTo(next: number) {
    if (busy || (next === step && Object.keys(pending).length === 0)) return
    if (!claim || access === 'none') {
      setStep(next)
      return
    }
    setBusy(true)
    try {
      if (await save({ ...pending, wizardStep: next as WizardStep })) setStep(next)
    } finally {
      setBusy(false)
    }
  }

  /** Back to capture from the check step; goTo saves the pending answers first. */
  const onBack = () => void goTo(0)

  function renderStep() {
    if (step === 0) {
      return (
        <StepCapture
          claim={claim ?? null}
          persons={personList}
          personId={claim ? claim.personId : (pickedPersonId ?? holderId)}
          onPersonChange={setPickedPersonId}
          readOnly={!!claim && !documentsEditable}
          onCreated={(createdId) => setMoved({ id: createdId, step: 0 })}
          onBeforeEdit={reopenIfReady}
          onNotice={setNotices}
        />
      )
    }
    if (!claim) return null
    if (step === 1) {
      return (
        <StepReading
          claim={claim}
          facilities={data.facilities}
          canFill={access === 'full'}
          onDone={() => setStep(2)}
        />
      )
    }
    if (!view) return null
    return (
      <StepCheck
        claim={view}
        typeEditable={typeEditable}
        fieldsEditable={fieldsEditable}
        documentsEditable={documentsEditable}
        canReread={access === 'full'}
        account={ready}
        administrator={data.administrator}
        requirements={data.requirements}
        facilities={data.facilities}
        persons={personList}
        person={person}
        documents={docs}
        onChange={change}
        onBeforeEdit={reopenIfReady}
        onNotApplicable={(notApplicable) => save({ notApplicable }).then(() => undefined)}
        onChanged={() => {
          setEdits({ key: '', patch: {} })
          setRevision((n) => n + 1)
        }}
      />
    )
  }

  const stepName = t(STEP_NAMES[step as 0 | 1 | 2])
  const pagesCount = docs.length

  return (
    <section class="flex flex-col gap-4 py-4 pb-40 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)_20rem] lg:items-start lg:gap-6 lg:pb-8">
      <nav aria-label={t('claim.stepsLabel')} class="hidden lg:block lg:col-start-1 lg:row-start-1">
        <ol class="flex flex-col gap-1">
          {STEP_NAMES.map((key, index) => (
            <li key={key}>
              <button
                type="button"
                aria-current={index === step ? 'step' : undefined}
                disabled={!claim && index > 0}
                onClick={() => void goTo(index)}
                class="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-fluid-base text-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 aria-[current=step]:font-semibold aria-[current=step]:text-accent"
              >
                <span class="tabular-nums">{index + 1}.</span>
                {t(key)}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div class="flex flex-col gap-1 lg:hidden">
        <p class="text-fluid-sm font-medium text-ink-muted">{t('claim.progress', { step: step + 1, total: STEP_COUNT, name: stepName })}</p>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="presentation">
          <div class="h-full bg-accent" style={{ width: `${((step + 1) / STEP_COUNT) * 100}%` }} />
        </div>
      </div>

      {view && (
        <div class="lg:col-start-3 lg:row-start-1">
          <ChecksPanel
            claim={view}
            person={person}
            benefits={benefits}
            facility={facility}
            documents={docs}
            today={todayIso()}
          />
        </div>
      )}

      <div class="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
        {claim && access === 'none' && (
          <p role="status" class="rounded-xl bg-surface-2 p-3 text-fluid-sm text-ink">
            {t('claim.readOnly')}
          </p>
        )}
        {claim && access === 'supplement' && (
          <p role="status" class="rounded-xl bg-surface-2 p-3 text-fluid-sm text-ink">
            {t('claim.needInfoNote')}
          </p>
        )}
        {claim && claim.status === 'ready' && <p class="text-fluid-sm text-ink-muted">{t('claim.readyNote')}</p>}
        {notices.length > 0 && (
          <div role="status" class="flex flex-col gap-1 text-fluid-sm text-ink-muted">
            {notices.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {errors.length > 0 && (
          <div role="alert" class="flex flex-col gap-1 text-fluid-sm text-red-600 dark:text-red-400">
            {errors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}
        {renderStep()}
      </div>

      {step !== 1 && (
        <footer class="fixed inset-x-0 bottom-14 z-10 flex items-center justify-between gap-2 border-t border-surface-2 bg-surface p-3 lg:static lg:border-0 lg:bg-transparent lg:p-0">
          {step === 0 ? (
            <IconButton
              icon="ocr-run"
              label={t('claim.capture.read')}
              showLabel
              variant="primary"
              class="ml-auto"
              disabled={busy || !claim || pagesCount === 0}
              onClick={() => void goTo(1)}
            />
          ) : (
            <IconButton icon="camera" label={t('claim.capture.more')} showLabel disabled={busy} onClick={onBack} />
          )}
        </footer>
      )}
    </section>
  )
}
