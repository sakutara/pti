import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Dexie from 'dexie'
import { AppDB } from '../../src/db/db'
import type { Person } from '../../src/domain/types'
import { CLAIM_STATUSES, type Claim, type ClaimStatus } from '../../src/domain/claim-types'
import {
  canTransition,
  isCompleted,
  submissionKind,
  validateOutcome,
  UNDOABLE,
  undoTarget,
} from '../../src/domain/claim-status'
import type { ClaimEvent } from '../../src/domain/claim-types'
import { createDraft, getClaim, listClaims } from '../../src/data/claims-repo'

const ALLOWED: Array<[ClaimStatus, ClaimStatus]> = [
  ['draft', 'ready'],
  ['ready', 'submitted'],
  ['ready', 'draft'],
  ['submitted', 'need_info'],
  ['submitted', 'approved'],
  ['submitted', 'partially_approved'],
  ['submitted', 'rejected'],
  ['need_info', 'submitted'],
  ['need_info', 'rejected'],
  ['rejected', 'draft'],
  ['approved', 'paid'],
  ['partially_approved', 'paid'],
]

describe('claim-tracking.status: allowed transitions', () => {
  it('claim-tracking.status.partial: submitted may become partially_approved', () => {
    expect(canTransition('submitted', 'partially_approved')).toBe(true)
  })

  it('claim-tracking.status.invalid-transition: a paid claim allows no change at all', () => {
    for (const to of CLAIM_STATUSES) expect(canTransition('paid', to)).toBe(false)
  })

  it('claim-tracking.reapply.only-rejected: a rejected claim may only move to draft', () => {
    expect(canTransition('rejected', 'draft')).toBe(true)
    for (const to of CLAIM_STATUSES.filter((s) => s !== 'draft')) {
      expect(canTransition('rejected', to), `rejected -> ${to}`).toBe(false)
    }
  })

  it('claim-tracking.reapply.only-rejected: partially approved cannot be reopened as draft', () => {
    expect(canTransition('partially_approved', 'draft')).toBe(false)
  })

  it('claim-tracking.status.invalid-transition: a draft cannot skip ready and go straight to submitted', () => {
    expect(canTransition('draft', 'submitted')).toBe(false)
  })

  it('claim-submission.supplement.subject: need_info may return to submitted (resubmission)', () => {
    expect(canTransition('need_info', 'submitted')).toBe(true)
  })

  it('claim-tracking.status.invalid-transition: the table allows exactly the listed transitions', () => {
    const allowed = new Set(ALLOWED.map(([from, to]) => `${from}>${to}`))
    for (const from of CLAIM_STATUSES) {
      for (const to of CLAIM_STATUSES) {
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(allowed.has(`${from}>${to}`))
      }
    }
  })
})

describe('claims.wizard.fields: editing a ready claim', () => {
  it('claims.wizard.fields: a ready claim edited in the wizard goes back to draft', () => {
    expect(canTransition('ready', 'draft')).toBe(true)
  })

  it('claims.wizard.fields: a submitted claim cannot be reopened as draft', () => {
    expect(canTransition('submitted', 'draft')).toBe(false)
  })
})

describe('claim-submission: submission kind', () => {
  it('claim-submission.supplement.subject: a need_info claim is a supplement', () => {
    expect(submissionKind({ status: 'need_info', submittedAt: 1 })).toBe('supplement')
  })

  it('claim-tracking.reapply.files-and-originals: a reopened draft with a past submission is a reapply', () => {
    expect(submissionKind({ status: 'draft', submittedAt: 1 })).toBe('reapply')
  })

  it('claim-tracking.reapply.files-and-originals: a ready claim with a past submission is a reapply', () => {
    expect(submissionKind({ status: 'ready', submittedAt: 1 })).toBe('reapply')
  })

  it('claim-submission.supplement.first-ignores-text: a draft never sent is a first submission', () => {
    expect(submissionKind({ status: 'draft', submittedAt: null })).toBe('first')
    expect(submissionKind({ status: 'ready', submittedAt: null })).toBe('first')
  })
})

describe('claim-tracking.status: outcome validation', () => {
  it('claim-tracking.status.need-info-empty: need_info without a note is valid', () => {
    expect(validateOutcome('need_info', null, 750000, null)).toBeNull()
  })

  it('claim-tracking.status.partial: partially approved with an amount within the total and a reason is valid', () => {
    expect(validateOutcome('partially_approved', 500000, 750000, 'Thuốc bổ không được chi trả')).toBeNull()
  })

  it('claim-tracking.status.amount-too-high: approved above the total is refused on approvedAmount', () => {
    expect(validateOutcome('approved', 800000, 750000, null)).toEqual({
      field: 'approvedAmount',
      code: 'error.amountTooHigh',
    })
  })

  it('claim-tracking.status.amount-too-high: an amount equal to the total is allowed', () => {
    expect(validateOutcome('approved', 750000, 750000, null)).toBeNull()
  })

  it('claim-tracking.status.partial: approved and partially approved need an amount', () => {
    expect(validateOutcome('approved', null, 750000, null)).toEqual({ field: 'approvedAmount', code: 'error.amountRequired' })
    expect(validateOutcome('partially_approved', null, 750000, 'Lý do')).toEqual({
      field: 'approvedAmount',
      code: 'error.amountRequired',
    })
  })

  it('claim-tracking.status.partial: an amount must be a whole number of at least 0', () => {
    expect(validateOutcome('approved', -1, 750000, null)).toEqual({ field: 'approvedAmount', code: 'error.amountInvalid' })
    expect(validateOutcome('approved', 1.5, 750000, null)).toEqual({ field: 'approvedAmount', code: 'error.amountInvalid' })
    expect(validateOutcome('approved', 0, 750000, null)).toBeNull()
  })

  it('claim-tracking.status.partial: partially approved and rejected need a reason', () => {
    expect(validateOutcome('partially_approved', 500000, 750000, '   ')).toEqual({
      field: 'rejectionReason',
      code: 'error.reasonRequired',
    })
    expect(validateOutcome('rejected', null, 750000, null)).toEqual({ field: 'rejectionReason', code: 'error.reasonRequired' })
    expect(validateOutcome('rejected', null, 750000, 'Ngoài phạm vi')).toBeNull()
  })

  it('claim-tracking.status.partial: approved needs no reason', () => {
    expect(validateOutcome('approved', 750000, 750000, null)).toBeNull()
  })

  it('claim-tracking.status.partial: statuses without an outcome are not checked', () => {
    expect(validateOutcome('submitted', null, 0, null)).toBeNull()
    expect(validateOutcome('need_info', null, 0, null)).toBeNull()
    expect(validateOutcome('paid', null, 0, null)).toBeNull()
  })
})

function ev(id: string, status: ClaimStatus, note = '', amount: number | null = null, deleted: 0 | 1 = 0): ClaimEvent {
  return { id, claimId: 'c1', at: 0, status, note, amount, updatedAt: 0, deleted }
}

describe('claim-tracking.correct: undo target', () => {
  it('claim-tracking.correct.not-submission: submitted is not undoable and yields no target', () => {
    expect(UNDOABLE).toEqual(['need_info', 'approved', 'partially_approved', 'rejected', 'paid'])
    expect(UNDOABLE).not.toContain('submitted')
    expect(undoTarget('submitted', [ev('e1', 'submitted')])).toBeNull()
  })

  it('claim-tracking.correct.rejected-to-approved: undoing a mistaken rejection returns to submitted with no amount or reason', () => {
    const events = [ev('e1', 'submitted'), ev('e2', 'rejected', 'Từ chối nhầm')]
    expect(undoTarget('rejected', events)).toEqual({
      eventId: 'e2',
      previous: 'submitted',
      approvedAmount: null,
      rejectionReason: null,
    })
  })

  it('claim-tracking.correct.restore-request: undoing a rejection after need_info restores the request note', () => {
    const events = [
      ev('e1', 'submitted'),
      ev('e2', 'need_info', 'Bổ sung giấy ra viện'),
      ev('e3', 'rejected', 'Hết hạn'),
    ]
    expect(undoTarget('rejected', events)).toEqual({
      eventId: 'e3',
      previous: 'need_info',
      approvedAmount: null,
      rejectionReason: 'Bổ sung giấy ra viện',
    })
  })

  it('claim-tracking.correct.paid: undoing paid restores the partial amount and note', () => {
    const events = [
      ev('e1', 'submitted'),
      ev('e2', 'partially_approved', 'Thuốc bổ', 500000),
      ev('e3', 'paid'),
    ]
    expect(undoTarget('paid', events)).toEqual({
      eventId: 'e3',
      previous: 'partially_approved',
      approvedAmount: 500000,
      rejectionReason: 'Thuốc bổ',
    })
  })

  it('claim-tracking.correct.paid: undoing approved restores no amount when the previous status is submitted', () => {
    const events = [ev('e1', 'submitted'), ev('e2', 'approved', '', 750000)]
    expect(undoTarget('approved', events)).toEqual({
      eventId: 'e2',
      previous: 'submitted',
      approvedAmount: null,
      rejectionReason: null,
    })
  })

  it('claim-tracking.correct.paid: restores from the first event of the previous run', () => {
    const events = [
      ev('e1', 'submitted'),
      ev('e2', 'need_info', 'Bổ sung A'),
      ev('e3', 'need_info', 'Bổ sung B'),
      ev('e4', 'rejected'),
    ]
    expect(undoTarget('rejected', events)?.rejectionReason).toBe('Bổ sung A')
  })

  it('claim-tracking.correct.paid: an empty note on the previous event restores as null', () => {
    const events = [ev('e1', 'submitted'), ev('e2', 'need_info', '   '), ev('e3', 'rejected')]
    expect(undoTarget('rejected', events)?.rejectionReason).toBeNull()
  })

  it('claim-tracking.correct.rejected-to-approved: a run containing an originals event keeps it and targets only its first event', () => {
    const events = [
      ev('e1', 'submitted'),
      ev('e2', 'rejected', 'Nhầm'),
      ev('e3', 'rejected', 'Bản gốc đã nộp'),
    ]
    const target = undoTarget('rejected', events)
    expect(target?.eventId).toBe('e2')
    expect(target?.previous).toBe('submitted')
  })

  it('claim-tracking.correct.rejected-to-approved: a missing previous event yields null', () => {
    expect(undoTarget('rejected', [])).toBeNull()
    expect(undoTarget('rejected', [ev('e1', 'rejected')])).toBeNull()
  })

  it('claim-tracking.correct.rejected-to-approved: a current status with no matching last event yields null', () => {
    expect(undoTarget('rejected', [ev('e1', 'submitted'), ev('e2', 'approved')])).toBeNull()
  })

  it('claim-tracking.correct.rejected-to-approved: an impossible previous-to-current move yields null', () => {
    expect(undoTarget('rejected', [ev('e1', 'approved'), ev('e2', 'rejected')])).toBeNull()
  })

  it('claim-tracking.correct.rejected-to-approved: soft-deleted events are ignored', () => {
    expect(undoTarget('rejected', [ev('e1', 'submitted'), ev('e2', 'rejected', '', null, 1)])).toBeNull()
  })
})

describe('claim-tracking.archive.not-completed: isCompleted', () => {
  it('claim-tracking.archive.not-completed: only paid and rejected are completed', () => {
    for (const status of CLAIM_STATUSES) {
      expect(isCompleted({ status }), status).toBe(status === 'paid' || status === 'rejected')
    }
  })

  it('claim-tracking.archive.not-completed: an approved claim is not completed', () => {
    expect(isCompleted({ status: 'approved' })).toBe(false)
  })
})

describe('claim-tracking.delete-completed.not-completed: new claims and legacy rows', () => {
  let db: AppDB
  let dbName: string

  beforeEach(async () => {
    dbName = `claim-status-${Math.random().toString(36).slice(2)}`
    db = new AppDB(dbName)
    await db.persons.put({
      id: 'p1',
      name: 'Nguyễn Văn A',
      memberType: 'employee',
      deleted: 0,
      updatedAt: 1,
    } as unknown as Person)
  })

  afterEach(async () => {
    db.close()
    await Dexie.delete(dbName)
  })

  it('claim-tracking.delete-completed.not-completed: createDraft writes archivedAt null and no archived documents', async () => {
    const result = await createDraft(db, { personId: 'p1', type: 'outpatient' }, '2026-11-15')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.claim.archivedAt).toBeNull()
    expect(result.claim.archivedDocuments).toEqual([])
    const stored = await db.claims.get(result.claim.id)
    expect(stored?.archivedAt).toBeNull()
    expect(stored?.archivedDocuments).toEqual([])
  })

  it('claim-tracking.delete-completed.not-completed: a legacy row without the fields reads as null and []', async () => {
    const result = await createDraft(db, { personId: 'p1', type: 'outpatient' }, '2026-11-15')
    if (!result.ok) throw new Error('setup failed')
    const { archivedAt: _a, archivedDocuments: _d, ...legacy } = result.claim
    await db.claims.put(legacy as Claim)
    const read = await getClaim(db, result.claim.id)
    expect(read?.archivedAt).toBeNull()
    expect(read?.archivedDocuments).toEqual([])
    const listed = await listClaims(db)
    expect(listed[0].archivedAt).toBeNull()
    expect(listed[0].archivedDocuments).toEqual([])
  })
})
