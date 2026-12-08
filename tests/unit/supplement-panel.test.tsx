import { fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Claim, ClaimStatus } from '../../src/domain/claim-types'
import { updateClaim } from '../../src/data/claims-repo'
import { SupplementPanel } from '../../src/ui/wizard/SupplementPanel'

vi.mock('../../src/data/claims-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/claims-repo')>()
  return { ...actual, updateClaim: vi.fn(async () => ({ ok: true as const, claim: undefined })) }
})

type PanelClaim = Pick<Claim, 'id' | 'status' | 'submittedAt' | 'rejectionReason' | 'supplementText'>

const SUBMITTED_AT = '2026-11-20T08:00:00.000Z'

function claimOf(overrides: Partial<PanelClaim> & { status: ClaimStatus }): PanelClaim {
  return {
    id: 'claim-1',
    submittedAt: null,
    rejectionReason: null,
    supplementText: null,
    ...overrides,
  }
}

const LABEL = 'Thông tin bổ sung (gửi kèm trong email)'
const LONG_HINT = 'Văn bản dài, nên gửi qua Gmail'

beforeEach(() => {
  vi.mocked(updateClaim).mockClear()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('SupplementPanel', () => {
  it('claim-tracking.reapply.reopen: shows the rejection reason at the top of a reopened claim', () => {
    const claim = claimOf({
      status: 'draft',
      submittedAt: SUBMITTED_AT,
      rejectionReason: 'Thiếu chỉ định xét nghiệm',
    })
    render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    expect(screen.getByText('Lý do từ chối')).toBeTruthy()
    expect(screen.getByText('Thiếu chỉ định xét nghiệm')).toBeTruthy()
    expect(screen.getByLabelText(LABEL)).toBeTruthy()
  })

  it('claim-tracking.reapply.reopen: shows the PTI request for a claim that needs information', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT, rejectionReason: 'Thiếu hóa đơn' })
    render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    expect(screen.getByText('PTI yêu cầu bổ sung')).toBeTruthy()
    expect(screen.getByText('Thiếu hóa đơn')).toBeTruthy()
  })

  it('claim-tracking.reapply.reopen: hides the reason box when there is no reason', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT, rejectionReason: null })
    render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    expect(screen.queryByText('Lý do từ chối')).toBeNull()
    expect(screen.queryByText('PTI yêu cầu bổ sung')).toBeNull()
    expect(screen.getByLabelText(LABEL)).toBeTruthy()
  })

  it('claim-tracking.reapply.reopen: renders nothing for a claim that was never submitted', () => {
    const claim = claimOf({ status: 'draft', submittedAt: null })
    const { container } = render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    expect(container.innerHTML).toBe('')
  })

  it('claim-submission.supplement.offline: typing passes the text to the wizard so building right after sees it', () => {
    const onChange = vi.fn()
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT })
    render(<SupplementPanel claim={claim} editable onChange={onChange} />)

    fireEvent.input(screen.getByLabelText(LABEL), { target: { value: 'Mã chẩn đoán đúng là J02.9' } })

    expect(onChange).toHaveBeenLastCalledWith({ supplementText: 'Mã chẩn đoán đúng là J02.9' })
  })

  it('claim-submission.supplement.offline: leaving the field stores the text with updateClaim', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT })
    render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    const field = screen.getByLabelText(LABEL)
    fireEvent.input(field, { target: { value: 'Mã chẩn đoán đúng là J02.9' } })
    fireEvent.blur(field)

    expect(updateClaim).toHaveBeenCalledWith(expect.anything(), 'claim-1', {
      supplementText: 'Mã chẩn đoán đúng là J02.9',
    })
  })

  it('claim-submission.supplement.long-text: shows the hint above 1000 characters only', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT, supplementText: 'a'.repeat(1000) })
    const { rerender } = render(<SupplementPanel claim={claim} editable onChange={() => {}} />)
    expect(screen.queryByText(LONG_HINT)).toBeNull()

    rerender(
      <SupplementPanel
        claim={{ ...claim, supplementText: 'a'.repeat(1001) }}
        editable
        onChange={() => {}}
      />,
    )
    expect(screen.getByText(LONG_HINT)).toBeTruthy()
  })

  it('claim-submission.supplement.long-text: the textarea has 4 rows and comes first in the panel', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT })
    render(<SupplementPanel claim={claim} editable onChange={() => {}} />)

    const field = screen.getByLabelText(LABEL) as HTMLTextAreaElement
    expect(field.tagName).toBe('TEXTAREA')
    expect(field.rows).toBe(4)
  })

  it('claim-submission.supplement.offline: the textarea is read-only and never saves when the claim is not editable', () => {
    const claim = claimOf({ status: 'need_info', submittedAt: SUBMITTED_AT, supplementText: 'đã gửi' })
    render(<SupplementPanel claim={claim} editable={false} onChange={() => {}} />)

    const field = screen.getByLabelText(LABEL) as HTMLTextAreaElement
    expect(field.readOnly).toBe(true)
    fireEvent.blur(field)
    expect(updateClaim).not.toHaveBeenCalled()
  })
})
