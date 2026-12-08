import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, newId, now } from '../../src/db/db'
import type { Claim } from '../../src/domain/claim-types'
import { OutcomeForm } from '../../src/ui/OutcomeForm'

function submittedClaim(over: Partial<Claim> = {}): Claim {
  return {
    id: newId(),
    personId: 'p-1',
    type: 'outpatient',
    status: 'submitted',
    treatmentDate: '2026-11-20',
    facilityId: null,
    facilityName: 'Bệnh viện Mẫu',
    reason: 'Đau họng',
    originalsSubmittedAt: null,
    daysOff: 0,
    admissionDate: null,
    dischargeDate: null,
    bank: null,
    notApplicable: [],
    diagnosis: null,
    flags: {},
    totalClaimed: 750000,
    approvedAmount: null,
    rejectionReason: null,
    submittedAt: Date.UTC(2026, 10, 2),
    bundleFileIds: [],
    archivedAt: null,
    archivedDocuments: [],
    wizardStep: 5,
    sentVia: null,
    gmailThreadId: null,
    lastSubmittedFileIds: [],
    updatedAt: now(),
    deleted: 0,
    ...over,
  }
}

beforeEach(async () => {
  await db.transaction('rw', db.claims, db.claimEvents, db.outbox, async () => {
    await db.claims.clear()
    await db.claimEvents.clear()
    await db.outbox.clear()
  })
})

describe('claim-tracking.status: approved amount is read-only', () => {
  it('claim-tracking.status.approved-auto: "Được duyệt" shows the claim total read-only and saves it as the approved amount', async () => {
    const sent = submittedClaim()
    await db.claims.put(sent)
    render(<OutcomeForm claim={sent} />)

    fireEvent.change(screen.getByRole('combobox', { name: 'Kết quả' }), { target: { value: 'approved' } })

    expect(screen.queryByRole('textbox', { name: 'Số tiền được duyệt' })).toBeNull()
    expect(screen.getByText('750.000 đ (bằng tổng yêu cầu)')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await waitFor(async () => {
      expect((await db.claims.get(sent.id))?.status).toBe('approved')
    })
    const row = await db.claims.get(sent.id)
    expect(row?.approvedAmount).toBe(750000)
    const events = await db.claimEvents.where('claimId').equals(sent.id).toArray()
    expect(events).toHaveLength(1)
    expect(events[0].status).toBe('approved')
    expect(events[0].amount).toBe(750000)
  })

  it('claim-tracking.status.partial: "Duyệt một phần" keeps the editable amount input', async () => {
    const sent = submittedClaim()
    await db.claims.put(sent)
    render(<OutcomeForm claim={sent} />)

    fireEvent.change(screen.getByRole('combobox', { name: 'Kết quả' }), { target: { value: 'partially_approved' } })

    expect(screen.getByRole('textbox', { name: 'Số tiền được duyệt' })).toBeInTheDocument()
    expect(screen.queryByText(/bằng tổng yêu cầu/)).toBeNull()
  })
})
