import type { PtiNoticeKind } from './pti-mail'

/**
 * applied: changed the claim. linked: matched a claim that needed no change. review: the user has to pick or look.
 * unknown: a PTI message the app cannot read. dismissed: the user waved it away.
 */
export type PtiOutcome = 'applied' | 'linked' | 'review' | 'unknown' | 'dismissed'

/**
 * What is kept from one PTI email. Deliberately small: no body, no bank account, no link, no address.
 */
export interface PtiUpdate {
  /** Gmail message id. */
  id: string
  threadId: string
  kind: PtiNoticeKind
  claimNo: string | null
  insuredName: string | null
  noticeDate: string | null
  claimed: number | null
  paid: number | null
  /** Epoch ms the email arrived. */
  receivedAt: number
  claimId: string | null
  outcome: PtiOutcome
  seen: 0 | 1
  updatedAt: number
}
