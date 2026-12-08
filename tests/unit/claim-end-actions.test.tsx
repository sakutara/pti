import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { beforeEach, describe, expect, it } from 'vitest'
import { claimStorage } from '../../src/data/claims-repo'
import { db, newId, now } from '../../src/db/db'
import type { Claim, ClaimEvent, ClaimStatus } from '../../src/domain/claim-types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { StoredFile } from '../../src/domain/types'
import { ClaimEndActions } from '../../src/ui/ClaimEndActions'

const PERSON = 'person-holder'
const MB = 1048576

function claimOf(over: Partial<Claim> = {}): Claim {
  return {
    id: newId(),
    personId: PERSON,
    type: 'outpatient',
    status: 'paid',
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
    approvedAmount: 750000,
    rejectionReason: null,
    submittedAt: now(),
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

/** Stores one document of the claim with one file per byte count. */
async function addDocument(claimId: string, fileBytes: number[]): Promise<DocumentRecord> {
  const fileIds: string[] = []
  for (const bytes of fileBytes) {
    const file: StoredFile = {
      id: newId(),
      ownerType: 'document',
      ownerId: claimId,
      kind: 'document',
      mime: 'image/jpeg',
      blob: new Blob([]),
      bytes,
      sha256: 'x',
      createdAt: now(),
      updatedAt: now(),
      deleted: 0,
    }
    await db.files.put(file)
    fileIds.push(file.id)
  }
  const doc: DocumentRecord = {
    id: newId(),
    personId: PERSON,
    claimId,
    category: 'prescription',
    fileIds,
    docDate: '2026-11-15',
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: now(),
    updatedAt: now(),
    deleted: 0,
  }
  await db.documents.put(doc)
  return doc
}

async function addEvents(claimId: string, count: number): Promise<ClaimEvent[]> {
  const events: ClaimEvent[] = []
  for (let i = 0; i < count; i++) {
    const event: ClaimEvent = {
      id: newId(),
      claimId,
      at: now() + i,
      status: 'submitted',
      note: `Sự kiện ${i + 1}`,
      amount: null,
      updatedAt: now(),
      deleted: 0,
    }
    await db.claimEvents.put(event)
    events.push(event)
  }
  return events
}

async function renderEnd(claim: Claim) {
  const storage = await claimStorage(db, claim.id)
  return render(<ClaimEndActions claim={claim} storage={storage} />)
}

beforeEach(async () => {
  await db.transaction('rw', [db.claims, db.claimEvents, db.documents, db.files, db.outbox, db.settings], async () => {
    await db.claims.clear()
    await db.claimEvents.clear()
    await db.documents.clear()
    await db.files.clear()
    await db.outbox.clear()
    await db.settings.clear()
  })
  window.location.hash = '#/claims/start'
})

describe('claim end actions', () => {
  it('claim-tracking.archive.run: archiving a paid claim after confirmation clears its documents and files, keeps its events, and leaves another claim untouched', async () => {
    const claim = claimOf({ status: 'paid' })
    await db.claims.put(claim)
    const doc = await addDocument(claim.id, [MB, MB / 2])
    const events = await addEvents(claim.id, 4)
    const other = claimOf({ status: 'approved', approvedAmount: null })
    await db.claims.put(other)
    const otherDoc = await addDocument(other.id, [MB])
    const outboxBefore = await db.outbox.count()

    await renderEnd(claim)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' }))
    expect(
      await screen.findByText(
        'Xóa 1 chứng từ và tệp đã dựng (1,5 MB), chỉ giữ thông tin hồ sơ và dòng thời gian. Không khôi phục được, kể cả từ bản sao lưu.',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ', exact: true }))

    await waitFor(async () => {
      expect((await db.claims.get(claim.id))?.archivedAt).not.toBeNull()
    })
    const archived = await db.claims.get(claim.id)
    expect(archived?.archivedDocuments).toEqual([{ category: 'prescription', docDate: '2026-11-15', amount: null, amountConfirmed: false }])
    expect(archived?.totalClaimed).toBe(750000)
    expect(archived?.approvedAmount).toBe(750000)
    expect((await db.documents.get(doc.id))?.deleted).toBe(1)
    for (const fileId of doc.fileIds) {
      const file = await db.files.get(fileId)
      expect(file?.deleted).toBe(1)
      expect(file?.bytes).toBe(0)
    }
    for (const event of events) expect((await db.claimEvents.get(event.id))?.deleted).toBe(0)
    expect((await db.documents.get(otherDoc.id))?.deleted).toBe(0)
    expect((await db.files.get(otherDoc.fileIds[0]))?.bytes).toBe(MB)
    expect((await db.claims.get(other.id))?.archivedAt).toBeNull()
    expect(await db.outbox.count()).toBeGreaterThan(outboxBefore)
    expect((await db.outbox.toArray()).map((op) => op.type)).toEqual(
      expect.arrayContaining(['claim.upsert', 'document.delete']),
    )
  })

  it('claim-tracking.archive.cancel: cancelling the archive confirmation writes nothing and returns focus to "Lưu trữ hồ sơ"', async () => {
    const claim = claimOf({ status: 'paid' })
    await db.claims.put(claim)
    const doc = await addDocument(claim.id, [MB])
    const before = await db.claims.get(claim.id)
    const outboxBefore = await db.outbox.count()

    await renderEnd(claim)
    const opener = screen.getByRole('button', { name: 'Lưu trữ hồ sơ' })
    fireEvent.click(opener)
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }))

    expect(document.activeElement).toBe(opener)
    expect(await db.claims.get(claim.id)).toEqual(before)
    expect((await db.documents.get(doc.id))?.deleted).toBe(0)
    expect((await db.files.get(doc.fileIds[0]))?.bytes).toBe(MB)
    expect(await db.outbox.count()).toBe(outboxBefore)
  })

  it('claim-tracking.archive.rejected-warning: the archive confirmation of a rejected claim says it cannot be resubmitted', async () => {
    const rejected = claimOf({ status: 'rejected', approvedAmount: null })
    await db.claims.put(rejected)
    await renderEnd(rejected)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' }))
    expect(await screen.findByText('Hồ sơ sẽ không nộp lại được nữa.')).toBeInTheDocument()
  })

  it('claim-tracking.archive.rejected-warning: a paid claim archive confirmation has no resubmission line', async () => {
    const paid = claimOf({ status: 'paid' })
    await db.claims.put(paid)
    await renderEnd(paid)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' }))
    await screen.findByRole('group', { name: 'Lưu trữ hồ sơ' })
    expect(screen.queryByText('Hồ sơ sẽ không nộp lại được nữa.')).toBeNull()
  })

  it('claim-tracking.archive.not-completed: an approved claim offers neither archive nor delete', async () => {
    const approved = claimOf({ status: 'approved', approvedAmount: null })
    await db.claims.put(approved)
    const { container } = await renderEnd(approved)
    expect(screen.queryByRole('button', { name: 'Lưu trữ hồ sơ' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xóa hồ sơ' })).toBeNull()
    expect(container).toBeEmptyDOMElement()
  })

  it('claim-tracking.archive.a11y: the end actions are buttons named "Lưu trữ hồ sơ" and "Xóa hồ sơ", and the confirmation is a group named after its button', async () => {
    const claim = claimOf({ status: 'paid' })
    await db.claims.put(claim)
    await renderEnd(claim)
    expect(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xóa hồ sơ' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' }))
    const group = await screen.findByRole('group', { name: 'Lưu trữ hồ sơ' })
    expect(within(group).getByRole('button', { name: 'Lưu trữ', exact: true })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: 'Hủy' })).toBeInTheDocument()
  })

  it('claim-tracking.archive.twice: a stale archive on an already archived claim shows the error and writes nothing', async () => {
    const stale = claimOf({ status: 'paid' })
    await db.claims.put({ ...stale, archivedAt: now(), archivedDocuments: [] })
    await renderEnd(stale)
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ hồ sơ' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu trữ', exact: true }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Hồ sơ đã lưu trữ nên không sửa được.')
  })

  it('claim-tracking.delete-completed.run: deleting a paid claim after confirmation soft-deletes it, its events and documents, empties their files, leaves another claim untouched and returns to the list', async () => {
    const claim = claimOf({ status: 'paid' })
    await db.claims.put(claim)
    const doc = await addDocument(claim.id, [MB])
    const docs2 = await addDocument(claim.id, [MB, MB])
    const docs3 = await addDocument(claim.id, [MB])
    const events = await addEvents(claim.id, 4)
    const other = claimOf({ status: 'rejected', approvedAmount: null })
    await db.claims.put(other)
    const otherDoc = await addDocument(other.id, [MB])
    const otherEvents = await addEvents(other.id, 2)

    await renderEnd(claim)
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hồ sơ' }))
    expect(
      await screen.findByText('Xóa hẳn hồ sơ này, dòng thời gian và 3 chứng từ (4,0 MB). Không khôi phục được.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hẳn', exact: true }))

    await waitFor(async () => {
      expect((await db.claims.get(claim.id))?.deleted).toBe(1)
    })
    expect(window.location.hash).toBe('#/claims')
    for (const event of events) expect((await db.claimEvents.get(event.id))?.deleted).toBe(1)
    for (const d of [doc, docs2, docs3]) {
      expect((await db.documents.get(d.id))?.deleted).toBe(1)
      for (const fileId of d.fileIds) {
        expect((await db.files.get(fileId))?.deleted).toBe(1)
        expect((await db.files.get(fileId))?.bytes).toBe(0)
      }
    }
    expect((await db.claims.get(other.id))?.deleted).toBe(0)
    expect((await db.documents.get(otherDoc.id))?.deleted).toBe(0)
    expect((await db.files.get(otherDoc.fileIds[0]))?.bytes).toBe(MB)
    for (const event of otherEvents) expect((await db.claimEvents.get(event.id))?.deleted).toBe(0)
    expect((await db.outbox.toArray()).map((op) => op.type)).toEqual(
      expect.arrayContaining(['claim.delete', 'claimEvent.delete', 'document.delete', 'file.delete']),
    )
  })

  it('claim-tracking.delete-completed.cancel: cancelling the delete confirmation writes nothing and returns focus to "Xóa hồ sơ"', async () => {
    const claim = claimOf({ status: 'paid' })
    await db.claims.put(claim)
    const doc = await addDocument(claim.id, [MB])
    const events = await addEvents(claim.id, 2)
    const before = await db.claims.get(claim.id)
    const outboxBefore = await db.outbox.count()

    await renderEnd(claim)
    const opener = screen.getByRole('button', { name: 'Xóa hồ sơ' })
    fireEvent.click(opener)
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }))

    expect(document.activeElement).toBe(opener)
    expect(await db.claims.get(claim.id)).toEqual(before)
    expect((await db.documents.get(doc.id))?.deleted).toBe(0)
    expect((await db.files.get(doc.fileIds[0]))?.bytes).toBe(MB)
    for (const event of events) expect((await db.claimEvents.get(event.id))?.deleted).toBe(0)
    expect(await db.outbox.count()).toBe(outboxBefore)
  })

  it('claim-tracking.delete-completed.not-completed: a submitted claim offers no delete and no archive', async () => {
    const submitted: Claim = claimOf({ status: 'submitted' as ClaimStatus, submittedAt: now() })
    await db.claims.put(submitted)
    const { container } = await renderEnd(submitted)
    expect(screen.queryByRole('button', { name: 'Xóa hồ sơ' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lưu trữ hồ sơ' })).toBeNull()
    expect(container).toBeEmptyDOMElement()
  })
})
