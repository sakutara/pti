// Status transitions of a claim and the rules for recording an outcome. Used by claims-repo.setStatus.
import type { Claim, ClaimEvent, ClaimStatus } from './claim-types'

/**
 * Allowed moves. draft -> ready and ready -> submitted are the app's own steps; ready -> draft happens when a ready claim
 * is edited in the wizard; the rest follow the insurer's reply. rejected -> draft happens only through reopening
 * the claim for resubmission.
 */
export const CLAIM_TRANSITIONS: Readonly<Record<ClaimStatus, readonly ClaimStatus[]>> = {
  draft: ['ready'],
  ready: ['submitted', 'draft'],
  submitted: ['need_info', 'approved', 'partially_approved', 'rejected'],
  need_info: ['submitted', 'rejected'],
  approved: ['paid'],
  partially_approved: ['paid'],
  rejected: ['draft'],
  paid: [],
}

export function canTransition(from: ClaimStatus, to: ClaimStatus): boolean {
  return CLAIM_TRANSITIONS[from].includes(to)
}

/** A claim is completed when its insurer outcome is final: paid or rejected (archive and delete need this). */
export function isCompleted(c: Pick<Claim, 'status'>): boolean {
  return c.status === 'paid' || c.status === 'rejected'
}

export type SubmissionKind = 'first' | 'supplement' | 'reapply'

/**
 * Which kind of submission the next send is: need_info -> supplement; a draft or ready claim that was sent before
 * (submittedAt set) -> reapply; anything else -> first.
 */
export function submissionKind(c: Pick<Claim, 'status' | 'submittedAt'>): SubmissionKind {
  if (c.status === 'need_info') return 'supplement'
  if ((c.status === 'draft' || c.status === 'ready') && c.submittedAt !== null) return 'reapply'
  return 'first'
}

export type OutcomeErrorCode =
  | 'error.amountRequired'
  | 'error.amountInvalid'
  | 'error.amountTooHigh'
  | 'error.reasonRequired'

export interface OutcomeError {
  /** The input field the message belongs to. */
  field: 'approvedAmount' | 'rejectionReason'
  code: OutcomeErrorCode
}

/**
 * Checks the amount and reason recorded with an outcome. approved and partially_approved need a whole-VND amount
 * from 0 up to the claim total; partially_approved and rejected need a reason. Other statuses are not checked.
 * Returns the first problem, or null.
 */
export function validateOutcome(
  status: ClaimStatus,
  amount: number | null,
  total: number,
  reason: string | null,
): OutcomeError | null {
  if (status === 'approved' || status === 'partially_approved') {
    if (amount === null) return { field: 'approvedAmount', code: 'error.amountRequired' }
    if (!Number.isInteger(amount) || amount < 0) return { field: 'approvedAmount', code: 'error.amountInvalid' }
    if (amount > total) return { field: 'approvedAmount', code: 'error.amountTooHigh' }
  }
  if ((status === 'partially_approved' || status === 'rejected') && (reason === null || reason.trim() === '')) {
    return { field: 'rejectionReason', code: 'error.reasonRequired' }
  }
  return null
}

/** Statuses that an outcome correction may undo. A submission is never undoable. */
export const UNDOABLE: readonly ClaimStatus[] = ['need_info', 'approved', 'partially_approved', 'rejected', 'paid']

export interface UndoTarget {
  /** The first event of the current run: the mistaken event that gets soft-deleted. */
  eventId: string
  /** The status the claim returns to. */
  previous: ClaimStatus
  approvedAmount: number | null
  rejectionReason: string | null
}

/**
 * Works out what undoing the latest outcome does. events are the live events of the claim, oldest first. The run is
 * the trailing chain of events whose status is current; eventId is the run's first event, and later events in the run
 * stay as they are. previous is the status of the event just before the run, and must allow a move to current.
 * The amount is restored only when previous is approved or partially_approved, and the note (blank -> null) only when
 * previous is need_info, partially_approved or rejected; both come from the first event of the previous run.
 * Returns null when current is not undoable, the events are missing, or the move is not allowed.
 */
export function undoTarget(current: ClaimStatus, events: readonly ClaimEvent[]): UndoTarget | null {
  if (!UNDOABLE.includes(current)) return null
  const live = events.filter((e) => e.deleted === 0)
  let runStart = live.length
  while (runStart > 0 && live[runStart - 1].status === current) runStart--
  if (runStart === live.length || runStart === 0) return null
  const previous = live[runStart - 1].status
  if (!canTransition(previous, current)) return null

  let entryIndex = runStart - 1
  while (entryIndex > 0 && live[entryIndex - 1].status === previous) entryIndex--
  const entering = live[entryIndex]

  const note = entering.note.trim() === '' ? null : entering.note
  return {
    eventId: live[runStart].id,
    previous,
    approvedAmount: previous === 'approved' || previous === 'partially_approved' ? entering.amount : null,
    rejectionReason: previous === 'need_info' || previous === 'partially_approved' || previous === 'rejected' ? note : null,
  }
}
