import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi, afterAll } from 'vitest'
import { createAccount } from '../../src/data/account-repo'
import { accountState, loadAccount } from '../../src/data/account-state'
import { listClaimEvents, reopenClaim, setStatus } from '../../src/data/claims-repo'
import { resetDatasetCache } from '../../src/data/datasets'
import { db, newId, now } from '../../src/db/db'
import type { Claim } from '../../src/domain/claim-types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Person, PersonInput } from '../../src/domain/types'
import { ClaimsPage } from '../../src/pages/ClaimsPage'
import { KNOWN_PATTERNS, matchRoute, route } from '../../src/router'
import { setOnline } from '../setup'

// Passes through to the real repo; a test may queue one result (error or pending) for reopenClaim.
vi.mock('../../src/data/claims-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/claims-repo')>()
  return { ...actual, reopenClaim: vi.fn(actual.reopenClaim) }
})

const PUBLIC = join(process.cwd(), 'public')
const TODAY = '2026-11-26'

/** The page reads the administrator's reply times over fetch; serve them from public/ like the app does. */
function serveFromPublic(input: string | URL | Request): Promise<Response> {
  const path = new URL(String(input), 'http://localhost').pathname
  const body = readFileSync(join(PUBLIC, path))
  return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }))
}

const holderInput = (): PersonInput => ({
  role: 'holder',
  relation: 'self',
  memberType: 'employee',
  fullName: 'Nguyễn Văn A',
  dateOfBirth: '1990-05-01',
  idNumber: null,
  phone: null,
  email: null,
  address: null,
  employeeCode: 'NV-001',
  jobTitle: null,
  tier: 2,
  policyholderName: 'Công ty Mẫu',
  contractCode: 'HD-001',
  cardNumber: null,
  cardValidFrom: null,
  cardValidTo: null,
  bank: null,
})

let holder: Person

/** Local noon on the given day, so the date does not shift with the time zone. */
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12).getTime()

function claimOf(over: Partial<Claim> = {}): Claim {
  return {
    id: newId(),
    personId: holder.id,
    type: 'outpatient',
    status: 'draft',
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
    totalClaimed: 0,
    approvedAmount: null,
    rejectionReason: null,
    submittedAt: null,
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

async function seed() {
  await db.transaction('rw', db.account, db.persons, db.claims, db.claimEvents, db.documents, db.outbox, async () => {
    await db.account.clear()
    await db.persons.clear()
    await db.claims.clear()
    await db.claimEvents.clear()
    await db.documents.clear()
    await db.outbox.clear()
  })
  const created = await createAccount(db, holderInput(), TODAY)
  if (!created.ok) throw new Error('seed failed')
  holder = created.holder
  await loadAccount(db)
}

function openDetail(id: string) {
  route.value = { path: `/claims/${id}`, params: { id }, query: {} }
}

beforeEach(async () => {
  setOnline(true)
  resetDatasetCache()
  vi.stubGlobal('fetch', vi.fn(serveFromPublic))
  route.value = { path: '/claims', params: {}, query: {} }
  await seed()
})

afterAll(() => vi.unstubAllGlobals())

describe('claims.list', () => {
  it('claims.list.filter: "Đang xử lý" lists only the submitted and need_info claims', async () => {
    await db.claims.bulkPut([
      claimOf({ status: 'draft', treatmentDate: '2026-11-21' }),
      claimOf({ status: 'submitted', treatmentDate: '2026-11-02', totalClaimed: 750000, submittedAt: at(2026, 11, 2) }),
      claimOf({ status: 'need_info', treatmentDate: '2026-10-30', totalClaimed: 300000, submittedAt: at(2026, 10, 30) }),
      claimOf({ status: 'paid', treatmentDate: '2026-09-10', totalClaimed: 400000, approvedAmount: 400000 }),
    ])
    render(<ClaimsPage today={TODAY} />)
    await screen.findByRole('link', { name: /Đã gửi/ })

    fireEvent.click(screen.getByRole('button', { name: 'Đang xử lý' }))

    await waitFor(() => expect(screen.queryByRole('link', { name: /Đang soạn/ })).toBeNull())
    expect(screen.queryByRole('link', { name: /Đã chi trả/ })).toBeNull()
    expect(screen.getByRole('link', { name: /Đã gửi/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Cần bổ sung/ })).toBeInTheDocument()
  })

  it('claims.list.filter-toggle: status chips are text toggles with aria-pressed, no icon, and a pressed style', async () => {
    render(<ClaimsPage today={TODAY} />)
    const active = await screen.findByRole('button', { name: 'Đang hoạt động' })
    const drafting = screen.getByRole('button', { name: 'Đang soạn' })
    expect(active).toHaveAttribute('aria-pressed', 'true')
    expect(drafting).toHaveAttribute('aria-pressed', 'false')
    expect(drafting.querySelector('svg')).toBeNull()
    expect(drafting.className).toContain('aria-pressed:bg-accent')

    fireEvent.click(drafting)

    expect(drafting).toHaveAttribute('aria-pressed', 'true')
    expect(active).toHaveAttribute('aria-pressed', 'false')
  })

  it('claims.list.default-active: the page presses "Đang hoạt động" and lists only the draft, submitted, approved and partially approved claims', async () => {
    await db.claims.bulkPut([
      claimOf({ status: 'draft', treatmentDate: '2026-11-21' }),
      claimOf({ status: 'submitted', treatmentDate: '2026-11-02', totalClaimed: 750000, submittedAt: at(2026, 11, 2) }),
      claimOf({ status: 'approved', treatmentDate: '2026-10-25', totalClaimed: 500000, submittedAt: at(2026, 10, 26) }),
      claimOf({ status: 'partially_approved', treatmentDate: '2026-10-20', totalClaimed: 400000, submittedAt: at(2026, 10, 21) }),
      claimOf({ status: 'rejected', treatmentDate: '2026-10-10', totalClaimed: 300000, submittedAt: at(2026, 10, 11) }),
      claimOf({ status: 'paid', treatmentDate: '2026-09-10', totalClaimed: 400000, approvedAmount: 400000 }),
    ])
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('button', { name: 'Đang hoạt động' })).toHaveAttribute('aria-pressed', 'true')
    await screen.findByRole('link', { name: /Đang soạn/ })
    expect(screen.getAllByRole('link')).toHaveLength(4)
    expect(screen.queryByRole('link', { name: /Từ chối/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Đã chi trả/ })).toBeNull()
  })

  it('claims.list.no-all: the status chips are exactly the five groups, with no "Tất cả" chip', async () => {
    render(<ClaimsPage today={TODAY} />)
    const group = await screen.findByRole('group', { name: 'Nhóm trạng thái' })
    const chips = within(group)
      .getAllByRole('button')
      .map((chip) => chip.textContent)
    expect(chips).toEqual(['Đang hoạt động', 'Đang soạn', 'Đang xử lý', 'Bị từ chối', 'Đã xong'])
  })

  it('claims.list.done: "Đã xong" lists only the paid claim, and its row opens the detail', async () => {
    const paid = claimOf({ status: 'paid', treatmentDate: '2026-09-10', totalClaimed: 400000, approvedAmount: 400000 })
    await db.claims.bulkPut([
      claimOf({ status: 'approved', treatmentDate: '2026-10-25', totalClaimed: 500000, submittedAt: at(2026, 10, 26) }),
      claimOf({ status: 'rejected', treatmentDate: '2026-10-10', totalClaimed: 300000, submittedAt: at(2026, 10, 11) }),
      paid,
    ])
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Đã xong' }))

    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(1))
    expect(screen.getByRole('link', { name: /Đã chi trả/ })).toHaveAttribute('href', `#/claims/${paid.id}`)
  })

  it('claims.list.rejected: "Bị từ chối" lists only the rejected claim, whose detail offers "Sửa và nộp lại"', async () => {
    const rejected = claimOf({ status: 'rejected', totalClaimed: 300000, submittedAt: at(2026, 10, 11), rejectionReason: 'Hết hạn' })
    await db.claims.bulkPut([claimOf({ status: 'draft' }), rejected, claimOf({ status: 'paid', totalClaimed: 400000, approvedAmount: 400000 })])
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Bị từ chối' }))

    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(1))
    expect(screen.getByRole('link', { name: /Từ chối/ })).toHaveAttribute('href', `#/claims/${rejected.id}`)
    expect(screen.getByRole('button', { name: 'Sửa và nộp lại' })).toBeInTheDocument()
  })

  it('claims.list.archived-mark: an archived paid claim is listed under "Đã xong" with the mark "Đã lưu trữ"', async () => {
    await db.claims.put(
      claimOf({ status: 'paid', totalClaimed: 400000, approvedAmount: 400000, archivedAt: now(), archivedDocuments: [] }),
    )
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Đã xong' }))

    expect(await screen.findByText('Đã lưu trữ')).toBeInTheDocument()
  })

  it('claims.list.default-active: with no claims at all the active list says "Chưa có hồ sơ nào."', async () => {
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByText('Chưa có hồ sơ nào.')).toBeInTheDocument()
  })

  it('claims.list.default-active: when the active list is empty but claims exist, it says "Không có hồ sơ phù hợp bộ lọc."', async () => {
    await db.claims.put(claimOf({ status: 'paid', totalClaimed: 400000, approvedAmount: 400000 }))
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByText('Không có hồ sơ phù hợp bộ lọc.')).toBeInTheDocument()
  })

  it('claims.status-text.list: the status chips and each claim row are marked select-none', async () => {
    await db.claims.put(claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) }))
    render(<ClaimsPage today={TODAY} />)

    const row = await screen.findByRole('link', { name: /Đã gửi/ })
    expect(row.className).toContain('select-none')
    const chips = within(screen.getByRole('group', { name: 'Nhóm trạng thái' })).getAllByRole('button')
    for (const chip of chips) expect(chip.className).toContain('select-none')
  })

  it('claims.list.delete-draft: deleting a draft after confirmation soft-deletes it and returns its documents', async () => {
    const draft = claimOf({ status: 'draft' })
    await db.claims.put(draft)
    const file = {
      id: newId(),
      ownerType: 'document' as const,
      ownerId: draft.id,
      kind: 'document' as const,
      mime: 'image/jpeg',
      blob: new Blob([]),
      bytes: 2202009,
      sha256: 'x',
      createdAt: now(),
      updatedAt: now(),
      deleted: 0 as const,
    }
    await db.files.put(file)
    const doc: DocumentRecord = {
      id: newId(),
      personId: holder.id,
      claimId: draft.id,
      category: 'prescription',
      fileIds: [file.id],
      docDate: null,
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
    openDetail(draft.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Xóa hồ sơ nháp' }))
    expect(
      await screen.findByText('Xóa hồ sơ nháp này cùng 1 chứng từ (2,1 MB)? Ảnh đã chụp sẽ bị xóa, không khôi phục được.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xóa hồ sơ' }))

    await vi.waitFor(async () => {
      const row = await db.claims.get(draft.id)
      expect(row?.deleted).toBe(1)
    })
    const removed = await db.documents.get(doc.id)
    expect(removed?.deleted).toBe(1)
    expect(removed?.claimId).toBe(draft.id)
    const ops = await db.outbox.toArray()
    expect(ops.map((op) => op.type)).toEqual(expect.arrayContaining(['claim.delete', 'document.delete']))
    expect(ops.map((op) => op.type)).not.toContain('document.upsert')
  })

  it('claim-tracking.reapply.no-delete: a reopened draft (submittedAt set) shows no delete button', async () => {
    const reopened = claimOf({ status: 'draft', totalClaimed: 750000, submittedAt: at(2026, 11, 2), wizardStep: 2 })
    await db.claims.put(reopened)
    openDetail(reopened.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByRole('button', { name: 'Xóa hồ sơ nháp' })).toBeNull()
  })

  it('claims.list.no-delete-submitted: a submitted claim offers no delete action', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByRole('button', { name: 'Xóa hồ sơ nháp' })).toBeNull()
  })

  it('claim-tracking.overdue.mark: a submitted claim past its reply time is marked in the list', async () => {
    await db.claims.put(claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) }))
    render(<ClaimsPage today="2026-11-12" />)

    expect(await screen.findByText('Quá thời hạn phản hồi 7 ngày làm việc')).toBeInTheDocument()
  })

  it('claim-tracking.overdue.mark: a claim within its reply time is not marked', async () => {
    await db.claims.put(claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) }))
    render(<ClaimsPage today="2026-11-11" />)

    await screen.findByRole('link', { name: /Đã gửi/ })
    expect(screen.queryByText(/Quá thời hạn phản hồi/)).toBeNull()
  })

  it('claims.wizard.create-draft: /claims/new and /claims/:id/edit match before /claims/:id', () => {
    expect(matchRoute('/claims/new', KNOWN_PATTERNS)?.pattern).toBe('/claims/new')
    expect(matchRoute('/claims/c-1/edit', KNOWN_PATTERNS)?.pattern).toBe('/claims/:id/edit')
    expect(matchRoute('/claims/c-1', KNOWN_PATTERNS)).toEqual({ pattern: '/claims/:id', params: { id: 'c-1' } })
  })
})

describe('claim-tracking.status', () => {
  it('claim-tracking.status.partial: records a partial outcome with amount, reason and an event', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Kết quả' }), {
      target: { value: 'partially_approved' },
    })
    fireEvent.input(screen.getByRole('textbox', { name: 'Số tiền được duyệt' }), { target: { value: '500000' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Lý do' }), {
      target: { value: 'Thuốc bổ không được chi trả' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      const row = await db.claims.get(sent.id)
      expect(row?.status).toBe('partially_approved')
    })
    const row = await db.claims.get(sent.id)
    expect(row?.approvedAmount).toBe(500000)
    expect(row?.rejectionReason).toBe('Thuốc bổ không được chi trả')
    const events = await db.claimEvents.where('claimId').equals(sent.id).toArray()
    expect(events).toHaveLength(1)
    expect(events[0].status).toBe('partially_approved')
  })

  it('claim-tracking.status.partial: accepts an approved amount of 0 and refuses a number that is not whole', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Kết quả' }), { target: { value: 'partially_approved' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Số tiền được duyệt' }), { target: { value: '1,5' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Lý do' }), { target: { value: 'Thuốc bổ không được chi trả' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))
    expect(await screen.findByText('Số tiền phải là số nguyên từ 0 trở lên.')).toBeInTheDocument()
    expect((await db.claims.get(sent.id))?.status).toBe('submitted')

    fireEvent.input(screen.getByRole('textbox', { name: 'Số tiền được duyệt' }), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(sent.id))?.status).toBe('partially_approved')
    })
    expect((await db.claims.get(sent.id))?.approvedAmount).toBe(0)
  })

  it('claim-tracking.status.amount-too-high: a partially approved amount above the total is refused and nothing is saved', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Kết quả' }), { target: { value: 'partially_approved' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Số tiền được duyệt' }), { target: { value: '800000' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Lý do' }), { target: { value: 'Thuốc bổ không được chi trả' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Số tiền được duyệt không được lớn hơn tổng yêu cầu.',
    )
    const row = await db.claims.get(sent.id)
    expect(row?.status).toBe('submitted')
    expect(await db.claimEvents.where('claimId').equals(sent.id).count()).toBe(0)
  })

  it('claim-tracking.status.invalid-transition: a paid claim offers no status change', async () => {
    const paid = claimOf({ status: 'paid', totalClaimed: 400000, approvedAmount: 400000 })
    await db.claims.put(paid)
    openDetail(paid.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByText('Hồ sơ này không còn chuyển trạng thái nào.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Kết quả' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lưu kết quả' })).toBeNull()
  })

  it('claim-tracking.status.invalid-transition: a submitted claim only offers the reply statuses', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    const select = await screen.findByRole('combobox', { name: 'Kết quả' })
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(options).toEqual(['Cần bổ sung', 'Được duyệt', 'Duyệt một phần', 'Từ chối'])
  })

  it('claim-tracking.status.offline: an outcome recorded offline is stored with its outbox ops', async () => {
    setOnline(false)
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Kết quả' }), { target: { value: 'rejected' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Lý do' }), { target: { value: 'Hết hạn' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(sent.id))?.status).toBe('rejected')
    })
    const ops = await db.outbox.toArray()
    expect(ops.map((op) => op.type)).toEqual(expect.arrayContaining(['claim.upsert', 'claimEvent.upsert']))
  })

  it('claim-tracking.status.need-info-request: recording need_info with a note stores it as the rejection reason and the event note, and the detail shows it', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('combobox', { name: 'Kết quả' })).toHaveValue('need_info')
    fireEvent.input(screen.getByRole('textbox', { name: 'Nội dung PTI yêu cầu bổ sung (không bắt buộc)' }), {
      target: { value: 'Bổ sung giấy ra viện có dấu đỏ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(sent.id))?.status).toBe('need_info')
    })
    const row = await db.claims.get(sent.id)
    expect(row?.rejectionReason).toBe('Bổ sung giấy ra viện có dấu đỏ')
    const events = await db.claimEvents.where('claimId').equals(sent.id).toArray()
    expect(events).toHaveLength(1)
    expect(events[0].status).toBe('need_info')
    expect(events[0].note).toBe('Bổ sung giấy ra viện có dấu đỏ')

    const box = within(await screen.findByRole('region', { name: 'PTI yêu cầu bổ sung' }))
    expect(box.getByText('Bổ sung giấy ra viện có dấu đỏ')).toBeInTheDocument()
  })

  it('claim-tracking.status.need-info-request: a rejected claim shows its rejection reason box on the detail', async () => {
    const rejected = claimOf({ status: 'rejected', totalClaimed: 750000, rejectionReason: 'Thiếu chỉ định xét nghiệm' })
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('heading', { name: 'Lý do từ chối' })).toBeInTheDocument()
    expect(screen.getByText('Thiếu chỉ định xét nghiệm')).toBeInTheDocument()
  })

  it('claim-tracking.status.need-info-empty: recording need_info with an empty note saves a null rejection reason and shows no request box', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('textbox', { name: 'Nội dung PTI yêu cầu bổ sung (không bắt buộc)' })).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(sent.id))?.status).toBe('need_info')
    })
    const row = await db.claims.get(sent.id)
    expect(row?.rejectionReason).toBeNull()
    const events = await db.claimEvents.where('claimId').equals(sent.id).toArray()
    expect(events[0].note).toBe('')
    expect(screen.queryByRole('heading', { name: 'PTI yêu cầu bổ sung' })).toBeNull()
  })
})

describe('claims.status-text and claim-tracking.archive detail', () => {
  it('claims.status-text.detail: the status label, the overdue mark and each timeline date and status label are not selectable', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    await db.claimEvents.put({
      id: newId(),
      claimId: sent.id,
      at: at(2026, 11, 2),
      status: 'submitted',
      note: '',
      amount: null,
      updatedAt: now(),
      deleted: 0,
    })
    openDetail(sent.id)
    render(<ClaimsPage today="2026-11-12" />)

    const article = within(await screen.findByRole('article'))
    expect(await article.findByText('Quá thời hạn phản hồi 7 ngày làm việc')).toBeInTheDocument()
    expect(article.getByText('Quá thời hạn phản hồi 7 ngày làm việc').closest('.select-none')).not.toBeNull()
    expect((await article.findByText('02/11/2026')).closest('.select-none')).not.toBeNull()
    const statusLabels = article.getAllByText('Đã gửi')
    expect(statusLabels).toHaveLength(2)
    for (const label of statusLabels) expect(label.closest('.select-none')).not.toBeNull()
  })

  it('claims.status-text.reason-selectable: the reason text and the amounts are selectable', async () => {
    const rejected = claimOf({
      status: 'rejected',
      totalClaimed: 750000,
      submittedAt: at(2026, 11, 2),
      rejectionReason: 'Thiếu chỉ định xét nghiệm',
    })
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    const article = within(await screen.findByRole('article'))
    expect(await article.findByText('Thiếu chỉ định xét nghiệm')).toBeInTheDocument()
    expect(article.getByText('Thiếu chỉ định xét nghiệm').closest('.select-none')).toBeNull()
    expect(article.getByText('750.000 đ').closest('.select-none')).toBeNull()
  })

  it('claim-tracking.archive.detail: an archived claim shows "Đã lưu trữ ngày", its document summary without thumbnails, and no archive action', async () => {
    const archived = claimOf({
      status: 'paid',
      totalClaimed: 300000,
      approvedAmount: 300000,
      submittedAt: at(2026, 11, 2),
      archivedAt: at(2026, 12, 9),
      archivedDocuments: [{ category: 'invoice', docDate: '2026-11-15', amount: 300000, amountConfirmed: true }],
    })
    await db.claims.put(archived)
    openDetail(archived.id)
    render(<ClaimsPage today={TODAY} />)

    const article = within(await screen.findByRole('article'))
    const archivedOn = await article.findByText('Đã lưu trữ ngày 09/12/2026')
    expect(archivedOn.closest('.select-none')).not.toBeNull()
    expect(article.getByRole('heading', { name: 'Chứng từ (đã xóa ảnh khi lưu trữ)' })).toBeInTheDocument()
    expect(article.getByText('Hóa đơn · 15/11/2026 · 300.000 đ')).toBeInTheDocument()
    expect(article.queryByRole('img')).toBeNull()
    expect(article.queryByRole('button', { name: 'Lưu trữ hồ sơ' })).toBeNull()
  })

  it('claim-tracking.archive.read-only: an archived rejected claim offers no reapply, undo or outcome form, and the repo refuses reopen', async () => {
    const rejected = claimOf({
      status: 'rejected',
      totalClaimed: 750000,
      submittedAt: at(2026, 11, 2),
      rejectionReason: 'Hết hạn',
      archivedAt: at(2026, 12, 9),
    })
    await db.claims.put(rejected)
    await db.claimEvents.bulkPut([
      { id: newId(), claimId: rejected.id, at: at(2026, 11, 2), status: 'submitted', note: '', amount: null, updatedAt: now(), deleted: 0 },
      { id: newId(), claimId: rejected.id, at: at(2026, 11, 3), status: 'rejected', note: 'Hết hạn', amount: null, updatedAt: now(), deleted: 0 },
    ])
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    const article = within(await screen.findByRole('article'))
    expect(await article.findByText('Đã lưu trữ ngày 09/12/2026')).toBeInTheDocument()
    expect(article.queryByRole('button', { name: 'Sửa và nộp lại' })).toBeNull()
    expect(article.queryByRole('button', { name: 'Sửa kết quả' })).toBeNull()
    expect(article.queryByRole('combobox', { name: 'Kết quả' })).toBeNull()
    expect(article.queryByRole('button', { name: 'Lưu kết quả' })).toBeNull()

    const reopened = await reopenClaim(db, rejected.id)
    expect(reopened.ok).toBe(false)
    expect(Object.values(reopened.errors)).toContain('error.claimArchived')
  })
})

describe('claim-tracking.correct: sửa kết quả', () => {
  // A submitted claim whose outcome was recorded as rejected: the event trail is submitted, then rejected.
  async function rejectedByMistake(): Promise<Claim> {
    const ready = claimOf({ status: 'ready', totalClaimed: 750000 })
    await db.claims.put(ready)
    const sent = await setStatus(db, ready.id, 'submitted', {}, { note: '', amount: null })
    if (!sent.ok) throw new Error('seed failed')
    const result = await setStatus(db, ready.id, 'rejected', { rejectionReason: 'Thiếu chỉ định xét nghiệm' }, { note: 'Thiếu chỉ định xét nghiệm', amount: null })
    if (!result.ok) throw new Error('seed failed')
    return result.claim
  }

  it('claim-tracking.correct.rejected-to-approved: undo after confirmation returns to Đã gửi, then the outcome is recorded again as approved', async () => {
    const rejected = await rejectedByMistake()
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Sửa kết quả' }))
    const group = screen.getByRole('group', { name: 'Sửa kết quả' })
    fireEvent.click(within(group).getByRole('button', { name: 'Hoàn tác' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(rejected.id))?.status).toBe('submitted')
    })
    expect((await db.claims.get(rejected.id))?.rejectionReason).toBeNull()
    expect(await screen.findByRole('combobox', { name: 'Kết quả' })).toHaveFocus()

    fireEvent.change(screen.getByRole('combobox', { name: 'Kết quả' }), { target: { value: 'approved' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu kết quả' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(rejected.id))?.status).toBe('approved')
    })
    const row = await db.claims.get(rejected.id)
    expect(row?.approvedAmount).toBe(750000)
    expect(row?.rejectionReason).toBeNull()
    const live = await listClaimEvents(db, rejected.id)
    expect(live.map((e) => e.status)).toEqual(['submitted', 'approved'])
  })

  it('claim-tracking.correct.not-submission: a submitted claim offers no Sửa kết quả action', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('combobox', { name: 'Kết quả' })).toHaveValue('need_info')
    expect(screen.queryByRole('button', { name: 'Sửa kết quả' })).toBeNull()
  })

  it('claim-tracking.correct.not-submission: a rejected claim with no recorded outcome trail offers no undo', async () => {
    const rejected = claimOf({ status: 'rejected', totalClaimed: 750000, rejectionReason: 'Thiếu chỉ định xét nghiệm' })
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('heading', { name: 'Lý do từ chối' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sửa kết quả' })).toBeNull()
  })

  it('claim-tracking.correct.confirm: Hủy writes nothing, keeps the claim rejected and returns focus to Sửa kết quả', async () => {
    const rejected = await rejectedByMistake()
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    const action = await screen.findByRole('button', { name: 'Sửa kết quả' })
    fireEvent.click(action)
    const group = screen.getByRole('group', { name: 'Sửa kết quả' })
    expect(within(group).getByRole('button', { name: 'Hoàn tác' })).toHaveFocus()
    fireEvent.click(within(group).getByRole('button', { name: 'Hủy' }))

    expect(screen.queryByRole('group', { name: 'Sửa kết quả' })).toBeNull()
    expect(action).toHaveFocus()
    expect((await db.claims.get(rejected.id))?.status).toBe('rejected')
    const live = await listClaimEvents(db, rejected.id)
    expect(live.map((e) => e.status)).toEqual(['submitted', 'rejected'])
  })
})

describe('claim-tracking.reapply: sửa và nộp lại', () => {
  const rejectedClaim = (over: Partial<Claim> = {}) =>
    claimOf({
      status: 'rejected',
      totalClaimed: 750000,
      submittedAt: at(2026, 11, 2),
      rejectionReason: 'Thiếu chỉ định xét nghiệm',
      wizardStep: 5,
      ...over,
    })

  it('claim-tracking.reapply.reopen: tapping Sửa và nộp lại moves the rejected claim to draft and opens its edit route', async () => {
    const rejected = rejectedClaim()
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Sửa và nộp lại' }))

    await vi.waitFor(async () => {
      expect((await db.claims.get(rejected.id))?.status).toBe('draft')
    })
    await waitFor(() => expect(location.hash).toBe(`#/claims/${rejected.id}/edit`))
    const live = await listClaimEvents(db, rejected.id)
    expect(live.map((e) => e.note)).toContain('Mở lại để nộp lại')
  })

  it('claim-tracking.reapply.only-rejected: only a rejected claim offers Sửa và nộp lại', async () => {
    const approved = claimOf({ status: 'partially_approved', totalClaimed: 750000, submittedAt: at(2026, 11, 2), approvedAmount: 500000, rejectionReason: 'Thuốc bổ' })
    await db.claims.put(approved)
    openDetail(approved.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByRole('button', { name: 'Sửa và nộp lại' })).toBeNull()
  })

  it('claim-tracking.reapply.only-rejected: a submitted claim offers no Sửa và nộp lại', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByRole('button', { name: 'Sửa và nộp lại' })).toBeNull()
  })

  it('claim-tracking.reapply.only-rejected: a repo refusal is shown in role=alert and the claim stays put', async () => {
    const rejected = rejectedClaim()
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)
    vi.mocked(reopenClaim).mockResolvedValueOnce({ ok: false, errors: { status: 'error.statusTransitionInvalid' } })

    fireEvent.click(await screen.findByRole('button', { name: 'Sửa và nộp lại' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể chuyển sang trạng thái này.')
    expect((await db.claims.get(rejected.id))?.status).toBe('rejected')
  })

  it('claim-tracking.reapply.only-rejected: a thrown error is shown in role=alert', async () => {
    const rejected = rejectedClaim()
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)
    vi.mocked(reopenClaim).mockRejectedValueOnce(new Error('boom'))

    fireEvent.click(await screen.findByRole('button', { name: 'Sửa và nộp lại' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('claim-tracking.reapply.reopen: the button is disabled while the reopen is running', async () => {
    const rejected = rejectedClaim()
    await db.claims.put(rejected)
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)
    vi.mocked(reopenClaim).mockImplementationOnce(() => new Promise(() => {}))

    const button = await screen.findByRole('button', { name: 'Sửa và nộp lại' })
    fireEvent.click(button)

    await waitFor(() => expect(button).toBeDisabled())
  })

  it('claim-tracking.reapply.reopen: Sửa và nộp lại comes before Sửa kết quả in the actions', async () => {
    const rejected = rejectedClaim({ status: 'ready' })
    await db.claims.put(rejected)
    await setStatus(db, rejected.id, 'submitted', {}, { note: '', amount: null })
    await setStatus(db, rejected.id, 'rejected', { rejectionReason: 'Thiếu chỉ định xét nghiệm' }, { note: 'Thiếu chỉ định xét nghiệm', amount: null })
    openDetail(rejected.id)
    render(<ClaimsPage today={TODAY} />)

    const reapply = await screen.findByRole('button', { name: 'Sửa và nộp lại' })
    const undo = await screen.findByRole('button', { name: 'Sửa kết quả' })
    expect(reapply.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('claim-submission.gmail.open-thread', () => {
  it('claim-submission.gmail.open-thread: a claim sent by Gmail links to its thread', async () => {
    const sent = claimOf({
      status: 'submitted',
      totalClaimed: 750000,
      submittedAt: at(2026, 11, 2),
      sentVia: 'gmail',
      gmailThreadId: 't1',
    })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('link', { name: 'Mở thư trong Gmail' })).toHaveAttribute(
      'href',
      'https://mail.google.com/mail/u/0/#all/t1',
    )
  })

  it('claim-submission.gmail.open-thread: the thread id is encoded in the link', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2), gmailThreadId: 'a/b c' })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('link', { name: 'Mở thư trong Gmail' })).toHaveAttribute(
      'href',
      'https://mail.google.com/mail/u/0/#all/a%2Fb%20c',
    )
  })

  it('claim-submission.gmail.open-thread: a claim without a thread shows no Gmail link', async () => {
    const sent = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2), sentVia: 'mailto' })
    await db.claims.put(sent)
    openDetail(sent.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByRole('link', { name: 'Mở thư trong Gmail' })).toBeNull()
  })
})

describe('claims.wizard.resume', () => {
  it('claims.wizard.resume: a draft detail links to continue editing at #/claims/:id/edit', async () => {
    const draft = claimOf({ status: 'draft' })
    await db.claims.put(draft)
    openDetail(draft.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('link', { name: 'Tiếp tục soạn' })).toHaveAttribute('href', `#/claims/${draft.id}/edit`)
  })

  it('claims.wizard.resume: a need_info claim links to add documents and resend', async () => {
    const needInfo = claimOf({ status: 'need_info', totalClaimed: 300000, submittedAt: at(2026, 10, 30) })
    await db.claims.put(needInfo)
    openDetail(needInfo.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('link', { name: 'Bổ sung chứng từ và gửi lại' })).toHaveAttribute(
      'href',
      `#/claims/${needInfo.id}/edit`,
    )
  })
})

describe('claim-submission.originals: the detail page', () => {
  it('claim-submission.originals.reminder: a submitted inpatient claim shows the originals step on its detail', async () => {
    const inpatient = claimOf({ type: 'inpatient', status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2), admissionDate: '2026-11-01', dischargeDate: '2026-11-02' })
    await db.claims.put(inpatient)
    openDetail(inpatient.id)
    render(<ClaimsPage today={TODAY} />)

    expect(await screen.findByRole('heading', { name: 'Nộp bản gốc' })).toBeInTheDocument()
    expect(screen.getByText(/Tầng 2, Tòa nhà Thủy Lợi 4/)).toBeInTheDocument()
  })

  it('claim-submission.originals.not-needed: a submitted outpatient claim shows no originals step on its detail', async () => {
    const outpatient = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(outpatient)
    openDetail(outpatient.id)
    render(<ClaimsPage today={TODAY} />)

    await screen.findByRole('heading', { name: 'Ngoại trú' })
    expect(screen.queryByText(/Tầng 2, Tòa nhà Thủy Lợi 4/)).toBeNull()
  })
})

describe('document-library.view: thumbnails in the claim detail', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:thumb')
    URL.revokeObjectURL = vi.fn()
    const proto = (globalThis.HTMLDialogElement ?? HTMLElement).prototype as HTMLDialogElement
    proto.showModal = function (this: HTMLElement) {
      this.setAttribute('open', '')
    } as unknown as HTMLDialogElement['showModal']
    proto.close = function (this: HTMLElement) {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    } as HTMLDialogElement['close']
  })

  async function putDocument(
    claimId: string,
    mime: string,
    over: Partial<DocumentRecord> & Pick<DocumentRecord, 'category'>,
  ): Promise<DocumentRecord> {
    const file = {
      id: newId(),
      ownerType: 'document' as const,
      ownerId: claimId,
      kind: 'document' as const,
      mime,
      blob: new Blob(['page'], { type: mime }),
      bytes: 1000,
      sha256: 'x',
      createdAt: now(),
      updatedAt: now(),
      deleted: 0 as const,
    }
    await db.files.put(file)
    const doc: DocumentRecord = {
      id: newId(),
      personId: holder.id,
      claimId,
      fileIds: [file.id],
      docDate: null,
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
      ...over,
    }
    await db.documents.put(doc)
    return doc
  }

  it('document-library.view.submitted: the invoice thumbnail opens a dialog with its image, name, amount and "Trang 1 / 1"', async () => {
    const claim = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(claim)
    await putDocument(claim.id, 'image/jpeg', {
      category: 'invoice',
      docDate: '2026-11-15',
      amount: 750000,
      amountSource: 'manual',
      amountConfirmed: true,
    })
    await putDocument(claim.id, 'application/pdf', { category: 'prescription', docDate: '2026-11-20' })
    openDetail(claim.id)
    render(<ClaimsPage today={TODAY} />)

    const thumb = await screen.findByRole('button', { name: /^Xem Hóa đơn/ })
    expect(within(thumb).getByText('Hóa đơn, 15/11/2026, 750.000 đ')).toBeVisible()
    thumb.focus()
    fireEvent.click(thumb)

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(/Trang 1 \/ 1/)).toBeInTheDocument()
    expect(await within(dialog).findByRole('img', { name: 'Trang 1' })).toBeInTheDocument()
    expect(await within(dialog).findByText('750.000 đ')).toBeInTheDocument()
  })

  it('document-library.view.close: Escape closes the viewer and focus returns to the thumbnail that opened it', async () => {
    const claim = claimOf({ status: 'submitted', totalClaimed: 750000, submittedAt: at(2026, 11, 2) })
    await db.claims.put(claim)
    await putDocument(claim.id, 'image/jpeg', { category: 'invoice', amount: 750000, amountSource: 'manual', amountConfirmed: true })
    openDetail(claim.id)
    render(<ClaimsPage today={TODAY} />)

    const thumb = await screen.findByRole('button', { name: /^Xem Hóa đơn/ })
    thumb.focus()
    fireEvent.click(thumb)
    const dialog = await screen.findByRole('dialog')
    fireEvent(dialog, new Event('cancel', { cancelable: true }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(thumb)
  })

  it('claim-tracking.archive.detail: an archived claim shows no thumbnail buttons, only its summary list', async () => {
    const claim = claimOf({
      status: 'paid',
      totalClaimed: 300000,
      approvedAmount: 300000,
      submittedAt: at(2026, 11, 2),
      archivedAt: now(),
      archivedDocuments: [{ category: 'invoice', docDate: '2026-11-15', amount: 300000 }],
    })
    await db.claims.put(claim)
    await putDocument(claim.id, 'image/jpeg', { category: 'invoice', docDate: '2026-11-15', amount: 300000 })
    openDetail(claim.id)
    render(<ClaimsPage today={TODAY} />)

    const article = await screen.findByRole('article')
    expect(within(article).getByText('Hóa đơn · 15/11/2026 · 300.000 đ')).toBeInTheDocument()
    expect(within(article).queryAllByRole('button', { name: /^Xem / })).toHaveLength(0)
  })
})
