import { useState } from 'preact/hooks'
import type { ClaimPatch } from '../../data/claims-repo'
import { prepareClaim } from '../../data/claim-prepare'
import { db } from '../../db/db'
import type { Claim } from '../../domain/claim-types'
import type { DocumentRecord } from '../../domain/document-types'
import type { Facility } from '../../domain/facilities-schema'
import type { AdministratorConfig, ClaimRequirements } from '../../domain/requirements-schema'
import type { Account, Person } from '../../domain/types'
import { t } from '../../i18n'
import { todayIso } from '../../lib/dates'
import { IconButton } from '../IconButton'
import { ClaimPages } from './ClaimPages'
import { StepDocuments } from './StepDocuments'
import { StepInvoices } from './StepInvoices'
import { StepReview } from './StepReview'
import { StepTreatment } from './StepTreatment'
import { StepType } from './StepType'

export interface StepCheckProps {
  /** The claim with the pending answers applied. */
  claim: Claim
  /** Type and treatment: full access only. */
  fieldsEditable: boolean
  /** Pages, invoices and documents: full access, or documents access on a claim that needs information. */
  documentsEditable: boolean
  account: Account
  administrator: AdministratorConfig
  requirements: ClaimRequirements
  facilities: Facility[]
  persons: Person[]
  /** The insured person of the claim. */
  person: Person | null
  documents: DocumentRecord[]
  onChange(patch: ClaimPatch): void
  /** Called before any write; the wizard moves a ready claim back to draft here. */
  onBeforeEdit(): Promise<void>
  onNotApplicable(notApplicable: string[]): Promise<void>
  /** Called after the claim or its files change, so the wizard re-reads them. */
  onChanged(): void
}

/** Scrolls the check page to a section; the id comes from the review's links. */
function focusSection(sectionId: string) {
  document.getElementById(sectionId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}

/**
 * Step 3: check and send. One page with the sections in order: type, treatment, invoices, the pages read, the
 * documents checklist, then the review that builds and sends the claim. Every section autosaves through the wizard.
 */
export function StepCheck({
  claim,
  fieldsEditable,
  documentsEditable,
  account,
  administrator,
  requirements,
  facilities,
  persons,
  person,
  documents,
  onChange,
  onBeforeEdit,
  onNotApplicable,
  onChanged,
}: StepCheckProps) {
  const [busy, setBusy] = useState(false)

  /** Fills the claim again from its pages; the fields it finds replace the current answers. */
  async function reread() {
    setBusy(true)
    try {
      await onBeforeEdit()
      await prepareClaim(db, claim.id, facilities, todayIso())
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="flex flex-col gap-8">
      <section id="claim-section-type">
        <StepType
          memberType={person?.memberType ?? null}
          value={claim.type}
          readOnly={!fieldsEditable}
          hotline={administrator.hotline}
          onSelect={(type) => onChange({ type })}
        />
      </section>
      <section id="claim-section-treatment">
        <StepTreatment claim={claim} facilities={facilities} readOnly={!fieldsEditable} onChange={onChange} />
      </section>
      <section id="claim-section-invoices">
        <StepInvoices claim={claim} readOnly={!documentsEditable} onBeforeEdit={onBeforeEdit} />
      </section>
      <section id="claim-section-pages" aria-labelledby="claim-pages-title" class="flex flex-col gap-4">
        <h2 id="claim-pages-title" class="text-fluid-lg font-semibold text-ink">
          {t('claim.pages.title')}
        </h2>
        <ClaimPages claimId={claim.id} readOnly={!documentsEditable} allowCategory onBeforeEdit={onBeforeEdit} />
        {documentsEditable && (
          <div>
            <IconButton
              icon="ocr-run"
              label={t('claim.pages.reread')}
              showLabel
              disabled={busy}
              onClick={() => void reread()}
            />
          </div>
        )}
      </section>
      <section id="claim-section-documents">
        <StepDocuments
          claim={claim}
          requirements={requirements}
          person={person}
          readOnly={!documentsEditable}
          onBeforeEdit={onBeforeEdit}
          onNotApplicable={onNotApplicable}
        />
      </section>
      <StepReview
        claim={claim}
        account={account}
        administrator={administrator}
        requirements={requirements}
        persons={persons}
        documents={documents}
        onFocusSection={focusSection}
        onChanged={onChanged}
      />
    </div>
  )
}
