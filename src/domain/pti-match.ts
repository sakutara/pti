/** Finds the claim a PTI notice is about, and what the notice does to it. */
import type { Claim } from './claim-types'
import type { Person } from './types'
import type { PtiNotice } from './pti-mail'

export type PersonKey = Pick<Person, 'id' | 'fullName' | 'employeeCode'>

/** PTI writes names in capitals without diacritics. */
const plainName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

const isOpen = (c: Claim) => c.status === 'submitted' || c.status === 'need_info'

/** A claim PTI can be writing about: live, not archived, and sent at least once. */
const wasSent = (c: Claim) =>
  c.deleted === 0 && (c.archivedAt ?? null) === null && c.submittedAt !== null && c.status !== 'draft' && c.status !== 'ready'

/**
 * Candidate claims. The PTI claim number decides when a claim already holds it; otherwise the insured person plus the
 * incident date (receipt) or the claimed amount (settlement). Claims still waiting for an outcome win over the rest.
 * The caller acts only when exactly one comes back.
 */
export function matchNotice(notice: PtiNotice, claims: readonly Claim[], persons: readonly PersonKey[]): Claim[] {
  if (notice.kind === 'unknown' || notice.insuredName === null) return []
  const sent = claims.filter(wasSent)
  const byNumber = sent.filter((c) => c.ptiClaimNo === notice.claimNo)
  if (byNumber.length > 0) return byNumber

  const name = plainName(notice.insuredName)
  const insured = new Set(
    persons
      .filter(
        (p) =>
          plainName(p.fullName) === name &&
          // Dependents have no employee code of their own.
          (!p.employeeCode || !notice.employeeCode || p.employeeCode.trim() === notice.employeeCode),
      )
      .map((p) => p.id),
  )
  const found = sent.filter(
    (c) =>
      !c.ptiClaimNo &&
      insured.has(c.personId) &&
      (notice.kind === 'received'
        ? c.treatmentDate === notice.incidentDate || c.admissionDate === notice.incidentDate
        : c.totalClaimed === notice.claimed),
  )
  const open = found.filter(isOpen)
  return open.length > 0 ? open : found
}

/** received: note the receipt. link: only remember the claim number. review: the user has to look. */
export type PtiAction = 'received' | 'approve' | 'partial' | 'link' | 'review'

export function decide(notice: PtiNotice, claim: Claim): PtiAction {
  if (notice.kind === 'received') return claim.status === 'submitted' ? 'received' : 'link'
  if (!isOpen(claim)) return 'link'
  if (notice.paid === null || notice.paid > claim.totalClaimed) return 'review'
  return notice.paid === claim.totalClaimed ? 'approve' : 'partial'
}
