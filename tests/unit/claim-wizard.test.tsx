import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { readFileSync } from 'node:fs'
import { Blob as NodeBlob } from 'node:buffer'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccount } from '../../src/data/account-repo'
import { accountState, loadAccount } from '../../src/data/account-state'
import { resetDatasetCache } from '../../src/data/datasets'
import { startOcrQueue } from '../../src/data/ocr-queue'
import { ocrModel, OCR_MODEL_BYTES } from '../../src/data/ocr-model'
import ocrDocs from '../fixtures/ocr-docs.json'
import { db, newId, now } from '../../src/db/db'
import type { Claim, ClaimFlags, ClaimType } from '../../src/domain/claim-types'
import type { DocumentRecord } from '../../src/domain/document-types'
import type { Person, PersonInput } from '../../src/domain/types'
import { ClaimWizard } from '../../src/pages/ClaimWizard'
import { ChecksPanel } from '../../src/ui/ChecksPanel'
import { parseBenefits, type BenefitsDataset } from '../../src/domain/benefits-schema'
import type { Facility } from '../../src/domain/facilities-schema'
import { refreshRoute, route } from '../../src/router'
import { MISSING } from '../../src/i18n'

// fake-indexeddb keeps Node's native Blob intact but drops jsdom Blob bytes (same as documents-page.test.tsx).
vi.stubGlobal('Blob', NodeBlob)
afterAll(() => vi.unstubAllGlobals())

const { fakeDownscale, fakePdf } = vi.hoisted(() => ({
  fakeDownscale: async (file: Blob & { name?: string }) => ({
    blob: new Blob([await file.text()], { type: 'image/jpeg' }),
    // A file named "small-…" has its longest edge under the 1200 px low-resolution edge.
    width: file.name?.startsWith('small-') ? 800 : 2000,
    height: file.name?.startsWith('small-') ? 600 : 1500,
  }),
  fakePdf: async () => ({ pages: 1, encrypted: false, textLines: [] as string[] }),
}))

// Files are added through the real repo; only the browser-only decoders are replaced.
vi.mock('../../src/data/documents-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/documents-repo')>()
  return {
    ...actual,
    addFiles: (...args: Parameters<typeof actual.addFiles>) =>
      actual.addFiles(args[0], args[1], args[2], { downscale: fakeDownscale, readPdf: fakePdf }),
    storeClaimFiles: (...args: Parameters<typeof actual.storeClaimFiles>) =>
      actual.storeClaimFiles(args[0], args[1], args[2], args[3], { downscale: fakeDownscale, readPdf: fakePdf }),
  }
})
vi.mock('../../src/data/ocr-queue', () => ({ startOcrQueue: vi.fn(async () => {}) }))
// The model is not downloaded in tests; each test sets ocrModel.value itself.
vi.mock('../../src/data/ocr-model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/ocr-model')>()),
  initOcrModel: vi.fn(async () => {}),
}))

const PUBLIC = join(process.cwd(), 'public')
const TODAY = '2026-11-26'

/** The wizard loads the bundled datasets over fetch; serve them from public/ (the app precaches the same files). */
function serveFromPublic(input: string | URL | Request): Promise<Response> {
  const path = new URL(String(input), 'http://localhost').pathname
  const body = readFileSync(join(PUBLIC, path))
  return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }))
}

let holder: Person
let accountId: string

const holderInput = (): PersonInput => ({
  role: 'holder',
  relation: 'self',
  memberType: 'employee',
  fullName: 'Nguyễn Văn A',
  dateOfBirth: '1990-05-01',
  idNumber: null,
  phone: null,
  email: null,
  address: 'Số 1 Đường Lê Lợi, Quận 1',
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

function personOf(over: Partial<Person> = {}): Person {
  return {
    id: newId(),
    accountId,
    role: 'dependent',
    relation: 'spouse',
    memberType: 'sponsored',
    fullName: 'Nguyễn Thị B',
    dateOfBirth: '1992-03-03',
    idNumber: '079192000123',
    phone: null,
    email: null,
    address: 'Số 1 Đường Lê Lợi, Quận 1',
    employeeCode: null,
    jobTitle: null,
    tier: 2,
    policyholderName: null,
    contractCode: null,
    cardNumber: null,
    cardValidFrom: null,
    cardValidTo: null,
    cardFrontFileId: null,
    cardBackFileId: null,
    bank: null,
    updatedAt: now(),
    deleted: 0,
    ...over,
  }
}

function claimOf(over: Partial<Claim> = {}): Claim {
  return {
    id: newId(),
    personId: holder.id,
    type: 'outpatient',
    status: 'draft',
    treatmentDate: '2026-11-20',
    facilityId: null,
    facilityName: '',
    reason: '',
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
    wizardStep: 0,
    sentVia: null,
    gmailThreadId: null,
    lastSubmittedFileIds: [],
    updatedAt: now(),
    deleted: 0,
    ...over,
  }
}

function docOf(over: Partial<DocumentRecord> = {}): DocumentRecord {
  const t = now()
  return {
    id: newId(),
    personId: holder.id,
    claimId: null,
    category: 'invoice',
    fileIds: [],
    docDate: null,
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: t,
    updatedAt: t,
    deleted: 0,
    ...over,
  }
}

function setRoute(path: string) {
  history.replaceState(null, '', `#${path}`)
  refreshRoute()
}

async function seedClaim(over: Partial<Claim> = {}): Promise<Claim> {
  const claim = claimOf(over)
  await db.claims.put(claim)
  return claim
}

async function seedDoc(over: Partial<DocumentRecord> = {}): Promise<DocumentRecord> {
  const doc = docOf(over)
  await db.documents.put(doc)
  return doc
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(serveFromPublic))
})

beforeEach(async () => {
  resetDatasetCache()
  await Promise.all([
    db.account.clear(),
    db.persons.clear(),
    db.claims.clear(),
    db.claimEvents.clear(),
    db.documents.clear(),
    db.files.clear(),
    db.outbox.clear(),
  ])
  const created = await createAccount(db, holderInput(), TODAY)
  if (!created.ok) throw new Error('account setup failed')
  holder = created.holder
  accountId = created.account.id
  await loadAccount(db)
  vi.mocked(startOcrQueue).mockClear()
  ocrModel.value = { state: 'absent', loaded: 0, total: OCR_MODEL_BYTES }
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() })
  expect(accountState.value.status).toBe('ready')
})

const button = (name: string | RegExp) => screen.getByRole('button', { name })

/** A picked photo, shaped like a File (name and type) on Node's Blob so its bytes can be read. */
const pickedFile = (name = 'page.jpg') =>
  Object.assign(new NodeBlob(['page'], { type: 'image/jpeg' }), { name }) as unknown as File

describe('claims.wizard.create-draft: the capture step', () => {
  it('claims.wizard.create-draft: picking the holder and adding the first photo stores a draft with one page waiting to be read', async () => {
    setRoute('/claims/new')
    render(<ClaimWizard />)

    fireEvent.click(await screen.findByRole('button', { name: /Nguyễn Văn A/ }))
    const picker = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile()] } })

    await waitFor(async () => {
      const claims = await db.claims.toArray()
      expect(claims).toHaveLength(1)
      expect(claims[0]).toMatchObject({ status: 'draft', personId: holder.id })
      const docs = await db.documents.toArray()
      expect(docs).toHaveLength(1)
      expect(docs[0]).toMatchObject({ claimId: claims[0].id, personId: holder.id, category: 'other', ocrStatus: 'pending' })
    })
    await waitFor(() => expect(route.value.path).toMatch(/^\/claims\/[^/]+\/edit$/))
  })

  it('claims.wizard.create-draft: no draft is stored before a page is added', async () => {
    setRoute('/claims/new')
    render(<ClaimWizard />)

    fireEvent.click(await screen.findByRole('button', { name: /Nguyễn Văn A/ }))
    expect(await screen.findByRole('button', { name: 'Chụp ảnh' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chọn ảnh hoặc PDF' })).toBeInTheDocument()
    expect(await db.claims.count()).toBe(0)
  })

  it('claims.wizard.fields: the type step offers outpatient, dental, optical, inpatient and maternity to an employee', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    for (const label of ['Ngoại trú', 'Răng', 'Kính mắt', 'Nội trú', 'Thai sản']) {
      expect(await screen.findByRole('button', { name: label })).toBeInTheDocument()
    }
  })

  it('claims.check.optical-dependent: a dependent is not offered the optical claim type', async () => {
    const child = personOf({ relation: 'child', memberType: 'sponsored', fullName: 'Trần Văn C', dateOfBirth: '2015-01-01' })
    await db.persons.put(child)
    const claim = await seedClaim({ personId: child.id, wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    await screen.findByRole('button', { name: 'Ngoại trú' })
    expect(screen.queryByRole('button', { name: 'Kính mắt' })).toBeNull()
  })

  it('claims.wizard.accident-excluded: no accident type is offered and the PTI hotline is shown', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText(/Tai nạn và tử vong không làm qua app/)).toBeInTheDocument()
    expect(screen.getByText(/1900 5454 75/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tai nạn/ })).toBeNull()
    expect(document.body.textContent ?? '').not.toContain(MISSING)
  })
})

describe('document-library.add.capture: the capture step adds pages to the claim', () => {
  it('document-library.add.capture: a photo taken in a draft is stored with the claim id in its one document write', async () => {
    const claim = await seedClaim({ wizardStep: 0 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    const picker = (await waitFor(() => {
      const el = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement | null
      expect(el).not.toBeNull()
      return el
    })) as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile('receipt.jpg')] } })

    await waitFor(async () => {
      const docs = await db.documents.toArray()
      expect(docs).toHaveLength(1)
      expect(docs[0]).toMatchObject({ claimId: claim.id, personId: holder.id, category: 'other' })
    })
    const writes = (await db.outbox.toArray()).filter((op) => op.type === 'document.upsert')
    expect(writes).toHaveLength(1)
    expect(writes[0].payload).toMatchObject({ claimId: claim.id })
  })

  it('document-library.add.duplicate: the same photo in another claim of the person is accepted', async () => {
    const first = await seedClaim({ wizardStep: 0 })
    setRoute(`/claims/${first.id}/edit`)
    const view = render(<ClaimWizard />)
    const picker = (await waitFor(() => {
      const el = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement | null
      expect(el).not.toBeNull()
      return el
    })) as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile('same.jpg')] } })
    await waitFor(async () => expect(await db.documents.count()).toBe(1))
    view.unmount()

    const second = await seedClaim({ wizardStep: 0 })
    setRoute(`/claims/${second.id}/edit`)
    render(<ClaimWizard />)
    const again = (await waitFor(() => {
      const el = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement | null
      expect(el).not.toBeNull()
      return el
    })) as HTMLInputElement
    fireEvent.change(again, { target: { files: [pickedFile('same.jpg')] } })

    await waitFor(async () => {
      const docs = await db.documents.toArray()
      expect(docs).toHaveLength(2)
      expect(docs.map((d) => d.claimId).sort()).toEqual([first.id, second.id].sort())
    })
    expect(screen.queryByText('same.jpg đã có trong kho, không thêm lại.')).toBeNull()
  })

  it('document-library.add.duplicate: the same photo added again to the same claim is not stored twice and the app says so', async () => {
    const claim = await seedClaim({ wizardStep: 0 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)
    const picker = (await waitFor(() => {
      const el = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement | null
      expect(el).not.toBeNull()
      return el
    })) as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile('same.jpg')] } })
    await waitFor(async () => expect(await db.documents.count()).toBe(1))

    fireEvent.change(picker, { target: { files: [pickedFile('same.jpg')] } })

    expect(await screen.findByText('same.jpg đã có trong kho, không thêm lại.')).toBeInTheDocument()
    expect(await db.documents.count()).toBe(1)
  })
})

describe('claims.wizard.no-model: the reading step', () => {
  it('claims.wizard.no-model: without the model the download is offered and skipping fills the fields by hand', async () => {
    const claim = await seedClaim({ wizardStep: 1 })
    await seedDoc({ claimId: claim.id, category: 'other', ocrStatus: 'pending', fileIds: ['file-1'] })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByRole('button', { name: 'Tải bộ đọc chữ' })).toBeInTheDocument()
    expect(screen.getByText(/Đọc chứng từ trên máy cần bộ đọc chữ/)).toBeInTheDocument()
    fireEvent.click(button('Bỏ qua, tự điền'))

    await waitFor(async () => expect((await db.claims.get(claim.id))?.wizardStep).toBe(2))
    expect(await screen.findByLabelText('Lý do (ngắn gọn)')).toBeInTheDocument()
  })

  it('claims.wizard.no-model: the reading progress counts the pages read', async () => {
    const claim = await seedClaim({ wizardStep: 1 })
    await seedDoc({ claimId: claim.id, category: 'other', ocrStatus: 'done', ocrText: 'ĐƠN THUỐC', fileIds: ['file-1'] })
    await seedDoc({ claimId: claim.id, category: 'other', ocrStatus: 'pending', fileIds: ['file-2'] })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Đã đọc 1/2 trang')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '1')
  })
})

describe('claims.wizard.prefilled: reading fills the check step', () => {
  it('claims.wizard.prefilled: when the pages are read the check step opens with diagnosis and reason filled', async () => {
    ocrModel.value = { state: 'ready', loaded: 0, total: OCR_MODEL_BYTES }
    const claim = await seedClaim({ wizardStep: 1 })
    await seedDoc({
      claimId: claim.id,
      category: 'prescription',
      ocrStatus: 'done',
      ocrText: ocrDocs.prescription.join('\n'),
      docDate: '2026-11-15',
      fileIds: ['file-1'],
    })
    await seedDoc({
      claimId: claim.id,
      category: 'invoice',
      ocrStatus: 'done',
      ocrText: ocrDocs.einvoice.join('\n'),
      amount: 1250000,
      amountSource: 'ocr',
      docDate: '2026-11-15',
      fileIds: ['file-2'],
    })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    await waitFor(async () => expect((await db.claims.get(claim.id))?.wizardStep).toBe(2))
    expect(await screen.findByDisplayValue('J02.9 - Viêm họng cấp, không xác định')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Viêm họng cấp')).toBeInTheDocument()
    expect(startOcrQueue).toHaveBeenCalled()
  })
})

describe('claims.wizard.fields: treatment step and resume', () => {
  it('claims.wizard.fields: the treatment step asks reason, date, facility, diagnosis, days off and situation flags', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByLabelText('Lý do (ngắn gọn)')).toBeInTheDocument()
    expect(screen.getByLabelText('Ngày khám')).toBeInTheDocument()
    expect(screen.getByLabelText('Cơ sở y tế')).toBeInTheDocument()
    expect(screen.getByLabelText('Chẩn đoán')).toBeInTheDocument()
    expect(screen.getByLabelText('Số ngày nghỉ làm')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Chuyển viện' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Ngày nhập viện')).toBeNull()
  })

  it('claims.wizard.fields: inpatient asks admission and discharge dates instead of the examination date', async () => {
    const claim = await seedClaim({ type: 'inpatient', wizardStep: 2, admissionDate: '2026-11-01', treatmentDate: '2026-11-01' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByLabelText('Ngày nhập viện')).toBeInTheDocument()
    expect(screen.getByLabelText('Ngày ra viện')).toBeInTheDocument()
    expect(screen.queryByLabelText('Ngày khám')).toBeNull()
  })

  it('claims.wizard.facility-manual: a typed facility not in the dataset stores a null facilityId and the typed name', async () => {
    const claim = await seedClaim({ wizardStep: 2, reason: 'Đau họng' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    const facility = await screen.findByLabelText('Cơ sở y tế')
    fireEvent.input(facility, { target: { value: 'Phòng khám Gia Đình Mới' } })

    await waitFor(async () => {
      const stored = await db.claims.get(claim.id)
      expect(stored).toMatchObject({ facilityId: null, facilityName: 'Phòng khám Gia Đình Mới' })
    })
  })

  it('claims.wizard.facility-manual: a suggestion from the dataset stores its id and name', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    fireEvent.input(await screen.findByLabelText('Cơ sở y tế'), { target: { value: 'Bạch Mai' } })
    const suggestions = await screen.findAllByRole('button', { name: /Bạch Mai/ })
    expect(suggestions.length).toBeLessThanOrEqual(8)
    fireEvent.click(suggestions[0])

    await waitFor(async () => {
      const stored = await db.claims.get(claim.id)
      expect(stored?.facilityId).not.toBeNull()
      expect(stored?.facilityName).toContain('Bạch Mai')
    })
  })

  it('claims.wizard.resume: a draft at the check step opens there with the fields filled in', async () => {
    const claim = await seedClaim({ wizardStep: 4, reason: 'Đau họng', diagnosis: 'Viêm họng cấp' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Bước 3 / 3: Kiểm tra và gửi')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Đau họng')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Viêm họng cấp')).toBeInTheDocument()
  })

  it('claims.wizard.resume: an old step number from the six-step wizard shows the check step too', async () => {
    const claim = await seedClaim({ wizardStep: 5 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Bước 3 / 3: Kiểm tra và gửi')).toBeInTheDocument()
  })

  it('claims.wizard.offline: a treatment change is saved after a pause and queues a claim.upsert op', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    fireEvent.input(await screen.findByLabelText('Lý do (ngắn gọn)'), { target: { value: 'Đau bụng' } })
    expect((await db.claims.get(claim.id))?.reason).toBe('')

    await waitFor(async () => {
      const ops = await db.outbox.toArray()
      expect(ops.some((op) => op.type === 'claim.upsert' && op.entityId === claim.id)).toBe(true)
    })
    expect((await db.claims.get(claim.id))?.reason).toBe('Đau bụng')
  })

  it('claims.wizard.fields: editing a ready claim in the treatment step moves it back to draft', async () => {
    const claim = await seedClaim({ wizardStep: 2, status: 'ready', reason: 'Đau họng' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    fireEvent.input(await screen.findByLabelText('Lý do (ngắn gọn)'), { target: { value: 'Viêm họng' } })

    await waitFor(async () => {
      expect(await db.claims.get(claim.id)).toMatchObject({ status: 'draft', reason: 'Viêm họng' })
    })
  })

  it('claims.wizard.fields: a submitted claim is read-only in the wizard', async () => {
    const claim = await seedClaim({ wizardStep: 2, status: 'submitted', reason: 'Đau họng' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Hồ sơ đã gửi nên không sửa được. Xem ở danh sách hồ sơ.')).toBeInTheDocument()
    expect(await screen.findByLabelText('Lý do (ngắn gọn)')).toBeDisabled()
  })

  it('claims.docs.attach: a need_info claim takes photos at the capture step and keeps its status', async () => {
    const claim = await seedClaim({ wizardStep: 0, status: 'need_info', reason: 'Đau họng' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByRole('button', { name: 'Chọn ảnh hoặc PDF' })).toBeEnabled()
    expect(screen.getByText('Hồ sơ đang cần bổ sung: sửa được thông tin (trừ loại hồ sơ) và thêm chứng từ, trạng thái giữ nguyên.')).toBeInTheDocument()
  })
})

describe('claim-submission.supplement: a claim that needs information', () => {
  it('claim-submission.supplement.fields: the reason is editable, the type is locked with its note, and the status stays need_info', async () => {
    const claim = await seedClaim({ wizardStep: 2, status: 'need_info', reason: 'Đau họng' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    const reason = await screen.findByLabelText('Lý do (ngắn gọn)')
    expect(reason).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Ngoại trú' })).toBeDisabled()
    expect(screen.getByText('Loại hồ sơ không đổi được khi bổ sung.')).toBeInTheDocument()

    fireEvent.input(reason, { target: { value: 'Đau bụng' } })
    await waitFor(async () => {
      expect(await db.claims.get(claim.id)).toMatchObject({ reason: 'Đau bụng', status: 'need_info' })
    })
  })

  it('claim-submission.supplement.fields: adding a photo at the capture step still works', async () => {
    const claim = await seedClaim({ wizardStep: 0, status: 'need_info' })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    await screen.findByRole('button', { name: 'Chọn ảnh hoặc PDF' })
    const picker = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile()] } })

    await waitFor(async () => {
      const docs = await db.documents.toArray()
      expect(docs.filter((doc) => doc.claimId === claim.id)).toHaveLength(1)
    })
    expect((await db.claims.get(claim.id))?.status).toBe('need_info')
  })

  it('claim-submission.supplement.no-reread: reading a new page keeps the diagnosis and reason the user typed', async () => {
    ocrModel.value = { state: 'ready', loaded: 0, total: OCR_MODEL_BYTES }
    const claim = await seedClaim({
      wizardStep: 1,
      status: 'need_info',
      reason: 'Đau họng',
      diagnosis: 'Chẩn đoán tự nhập',
    })
    await seedDoc({
      claimId: claim.id,
      category: 'prescription',
      ocrStatus: 'done',
      ocrText: ocrDocs.prescription.join('\n'),
      docDate: '2026-11-15',
      fileIds: ['file-1'],
    })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Bước 3 / 3: Kiểm tra và gửi')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Chẩn đoán tự nhập')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Đau họng')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đọc lại từ chứng từ' })).toBeNull()
    expect(await db.claims.get(claim.id)).toMatchObject({ diagnosis: 'Chẩn đoán tự nhập', reason: 'Đau họng' })
  })
})

describe('claims.check.deadline: pre-submission checks panel', () => {
  let benefits: BenefitsDataset

  beforeAll(async () => {
    const raw = JSON.parse(readFileSync(join(PUBLIC, 'data/benefits/2026.json'), 'utf8'))
    const parsed = parseBenefits(raw)
    if (!parsed.ok) throw new Error(parsed.error)
    benefits = parsed.data
  })

  it('claims.check.deadline: shows the days left and the deadline date', () => {
    const claim = claimOf({ treatmentDate: '2026-01-10' })
    render(
      <ChecksPanel claim={claim} person={holder} benefits={benefits} facility={null} documents={[]} today="2026-11-26" />,
    )
    expect(screen.getByText('Còn 45 ngày để nộp hồ sơ (hạn 10/01/2027)')).toBeInTheDocument()
  })

  it('claims.check.deadline-passed: shows the passed deadline date', () => {
    const claim = claimOf({ treatmentDate: '2025-10-01' })
    render(
      <ChecksPanel claim={claim} person={holder} benefits={benefits} facility={null} documents={[]} today="2026-11-26" />,
    )
    expect(screen.getByText('Đã quá hạn nộp hồ sơ vào 01/10/2026')).toBeInTheDocument()
  })

  it('claims.check.blacklisted: a blacklisted facility shows the warning', () => {
    const claim = claimOf({ facilityId: 'x', facilityName: 'Cơ sở X' })
    const facility = {
      id: 'x',
      name: 'Cơ sở X',
      nameEn: null,
      phone: null,
      address: 'Hà Nội',
      provinceCode: null,
      provinceName: null,
      hours: null,
      specialty: null,
      inpatient: false,
      outpatient: false,
      dental: false,
      blacklisted: true,
      network: 'pti' as const,
    }
    render(
      <ChecksPanel claim={claim} person={holder} benefits={benefits} facility={facility} documents={[]} today="2026-11-26" />,
    )
    expect(screen.getByText('PTI không chi trả chi phí khám, điều trị tại cơ sở này.')).toBeInTheDocument()
  })
})

describe('claims.check: panel messages from runChecks', () => {
  const facilityOf = (over: Partial<Facility>): Facility => ({
    id: 'fac',
    name: 'Phòng khám Y',
    nameEn: null,
    phone: null,
    address: 'Hà Nội',
    provinceCode: null,
    provinceName: null,
    hours: null,
    specialty: null,
    inpatient: false,
    outpatient: false,
    dental: false,
    blacklisted: false,
    network: 'pti',
    ...over,
  })

  it('claims.check.not-covered: a tier without the maternity benefit warns with the tier and the benefit name', async () => {
    const raw = JSON.parse(readFileSync(join(PUBLIC, 'data/benefits/2026.json'), 'utf8'))
    const parsed = parseBenefits(raw)
    if (!parsed.ok) throw new Error(parsed.error)
    // The shipped data covers maternity for every member type; this copy removes it for sponsored members only.
    const withoutMaternity: BenefitsDataset = {
      ...parsed.data,
      benefits: parsed.data.benefits.map((b) =>
        b.category === 'maternity' ? { ...b, values: { ...b.values, sponsored: null } } : b,
      ),
    }
    const claim = claimOf({ type: 'maternity', treatmentDate: '2026-11-01', admissionDate: '2026-11-01' })
    render(
      <ChecksPanel
        claim={claim}
        person={personOf({ memberType: 'sponsored', tier: 2 })}
        benefits={withoutMaternity}
        facility={null}
        documents={[]}
        today="2026-11-26"
      />,
    )
    expect(screen.getByText('Hạng 2 không có quyền lợi thai sản')).toBeInTheDocument()
  })

  it('claims.check.direct-billing-hint: an outpatient claim at a direct-billing facility suggests bringing the card and ID', () => {
    const claim = claimOf({ facilityId: 'fac', facilityName: 'Phòng khám Y' })
    render(
      <ChecksPanel
        claim={claim}
        person={holder}
        benefits={null}
        facility={facilityOf({ outpatient: true })}
        documents={[]}
        today="2026-11-26"
      />,
    )
    expect(screen.getByText(/bảo lãnh viện phí ngoại trú/)).toBeInTheDocument()
    expect(screen.getByText(/mang thẻ và giấy tờ tùy thân/)).toBeInTheDocument()
  })
})

describe('claims.invoices: invoices step totals and actions', () => {
  async function openInvoices(over: Partial<Claim> = {}) {
    const claim = await seedClaim({ wizardStep: 3, ...over })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)
    await screen.findByText('Bước 3 / 3: Kiểm tra và gửi')
    return claim
  }

  it('document-ocr.review.layout: an invoice opens its image large in place and keeps the wizard state', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 200000, amountConfirmed: false, amountSource: 'ocr', fileIds: ['file-1'] })

    const toggle = await screen.findByRole('button', { name: 'Xem ảnh lớn' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)

    expect(screen.getByRole('button', { name: 'Xem ảnh lớn' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Số tiền hóa đơn 1')).toHaveValue('200000')
    expect(route.value.path).toBe(`/claims/${claim.id}/edit`)
  })

  it('document-ocr.review.confirm: an unconfirmed proposal is labelled and its confirm button marks it confirmed', async () => {
    const claim = await openInvoices()
    const doc = await seedDoc({ claimId: claim.id, amount: 200000, amountConfirmed: false, amountSource: 'ocr' })

    expect(await screen.findByText('Cần xác nhận')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận 200.000 đ' }))

    await waitFor(async () => expect((await db.documents.get(doc.id))?.amountConfirmed).toBe(true))
  })

  it('claims.invoices.total: two confirmed invoices of 300000 and 450000 total 750.000 đ', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    await seedDoc({ claimId: claim.id, amount: 450000, amountConfirmed: true, amountSource: 'manual' })
    await db.claims.update(claim.id, { totalClaimed: 750000 })

    expect(await screen.findByText('750.000 đ')).toBeInTheDocument()
  })

  it('claims.invoices.unconfirmed: an OCR amount not yet confirmed is marked and kept out of the total', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    await seedDoc({ claimId: claim.id, amount: 200000, amountConfirmed: false, amountSource: 'ocr' })
    await db.claims.update(claim.id, { totalClaimed: 300000 })

    expect(await screen.findByText('Cần xác nhận')).toBeInTheDocument()
    expect(await screen.findByText('300.000 đ', { selector: '[data-total]' })).toBeInTheDocument()
  })

  it('claims.invoices.remove: "Xóa hóa đơn" asks first and writes nothing until "Xóa", then the invoice is deleted and the total drops', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    const removable = await seedDoc({ claimId: claim.id, amount: 450000, amountConfirmed: true, amountSource: 'manual' })
    await db.claims.update(claim.id, { totalClaimed: 750000 })

    const row = (await screen.findByText('450.000 đ')).closest('li') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Xóa hóa đơn' }))
    expect(within(row).getByRole('group', { name: 'Xóa hóa đơn' })).toBeInTheDocument()
    expect((await db.documents.get(removable.id))?.deleted).not.toBe(1)

    fireEvent.click(within(row).getByRole('button', { name: 'Xóa' }))
    await waitFor(async () => {
      expect((await db.documents.get(removable.id))?.deleted).toBe(1)
      expect((await db.claims.get(claim.id))?.totalClaimed).toBe(300000)
    })
    expect(await screen.findByText('300.000 đ', { selector: '[data-total]' })).toBeInTheDocument()
  })

  it('claims.invoices.remove: "Hủy" keeps the invoice and writes nothing', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({ claimId: claim.id, amount: 450000, amountConfirmed: true, amountSource: 'manual' })

    const row = (await screen.findByText('450.000 đ')).closest('li') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Xóa hóa đơn' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Hủy' }))

    expect(within(row).getByRole('button', { name: 'Xóa hóa đơn' })).toBeInTheDocument()
    expect((await db.documents.get(invoice.id))?.deleted).not.toBe(1)
  })

  it('claims.invoices.pick: no control offers existing documents, and another claim\'s or a loose invoice is never listed', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    const other = await seedClaim({ type: 'dental' })
    await seedDoc({ claimId: other.id, amount: 999000, amountConfirmed: true, amountSource: 'manual' })
    await seedDoc({ claimId: null, amount: 120000, amountConfirmed: true, amountSource: 'manual' })

    expect(await screen.findByText('300.000 đ')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chọn từ kho' })).toBeNull()
    expect(screen.queryByText('999.000 đ')).toBeNull()
    expect(screen.queryByText('120.000 đ')).toBeNull()
  })

  it('claims.invoices.pick: a photo picked in the invoices step is added to this claim as an invoice', async () => {
    const claim = await openInvoices()
    const invoices = document.getElementById('claim-section-invoices') as HTMLElement
    const pick = invoices.querySelector('input[type="file"]:not([capture])') as HTMLInputElement
    fireEvent.change(pick, { target: { files: [pickedFile('hoadon.jpg')] } })

    await waitFor(async () => {
      const docs = (await db.documents.toArray()).filter((d) => d.claimId === claim.id)
      expect(docs).toHaveLength(1)
      expect(docs[0]).toMatchObject({ category: 'invoice', personId: claim.personId })
    })
  })

  it('claims.invoices.total: editing a confirmed amount updates the total live', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    await db.claims.update(claim.id, { totalClaimed: 300000 })

    const input = (await screen.findByLabelText('Số tiền hóa đơn 1')) as HTMLInputElement
    fireEvent.change(input, { target: { value: '350000' } })

    await waitFor(async () => {
      expect((await db.documents.get(invoice.id))?.amount).toBe(350000)
    })
    expect(await screen.findByText('350.000 đ', { selector: '[data-total]' })).toBeInTheDocument()
  })
})

describe('document-library.edit: invoice date, amount and suggestions in the invoice row', () => {
  async function openInvoices(over: Partial<Claim> = {}) {
    const claim = await seedClaim({ wizardStep: 3, ...over })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)
    await screen.findByText('Bước 3 / 3: Kiểm tra và gửi')
    return claim
  }

  it('document-library.edit.invoice: an invoice set to date 2026-11-20 and amount 750000 stores both as a confirmed manual amount', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({ claimId: claim.id, amount: 200000, amountConfirmed: false, amountSource: 'ocr' })

    fireEvent.change(await screen.findByLabelText('Ngày hóa đơn 1'), { target: { value: '2026-11-20' } })
    fireEvent.change(screen.getByLabelText('Số tiền hóa đơn 1'), { target: { value: '750000' } })

    await waitFor(async () => {
      expect(await db.documents.get(invoice.id)).toMatchObject({
        docDate: '2026-11-20',
        amount: 750000,
        amountSource: 'manual',
        amountConfirmed: true,
      })
    })
  })

  it('document-library.edit.invalid-amount: 0, a negative or a non-number amount is refused with an error and nothing is saved', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({ claimId: claim.id, amount: 200000, amountConfirmed: true, amountSource: 'manual' })
    const input = (await screen.findByLabelText('Số tiền hóa đơn 1')) as HTMLInputElement

    for (const raw of ['0', '-5', 'abc']) {
      fireEvent.change(input, { target: { value: raw } })
      // Wait for this alert specifically: an unrelated alert (person lookup) can show first while the claim loads.
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Số tiền phải là số nguyên dương.'))
      expect((await db.documents.get(invoice.id))?.amount).toBe(200000)
    }
  })

  it('document-library.edit.invoice-date: an invoice read with date 2026-11-15 changes to 2026-11-14 through "Ngày hóa đơn 1"', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({ claimId: claim.id, docDate: '2026-11-15', amount: 300000, amountConfirmed: true, amountSource: 'manual' })

    const input = (await screen.findByLabelText('Ngày hóa đơn 1')) as HTMLInputElement
    expect(input).toHaveValue('2026-11-15')
    fireEvent.change(input, { target: { value: '2026-11-14' } })

    await waitFor(async () => {
      expect((await db.documents.get(invoice.id))?.docDate).toBe('2026-11-14')
    })
  })

  it('document-library.edit.suggested-amount: tapping the 2.500.000 suggestion of an unconfirmed invoice confirms it and the total follows', async () => {
    const claim = await openInvoices()
    const invoice = await seedDoc({
      claimId: claim.id,
      amount: 2718900,
      amountConfirmed: false,
      amountSource: 'ocr',
      ocrStatus: 'done',
      ocrCandidates: [
        { amount: 2718900, confidence: 'high' },
        { amount: 2500000, confidence: 'low' },
      ],
    })
    await db.claims.update(claim.id, { totalClaimed: 0 })

    fireEvent.click(await screen.findByRole('button', { name: '2.500.000 đ' }))

    await waitFor(async () => {
      expect(await db.documents.get(invoice.id)).toMatchObject({
        amount: 2500000,
        amountSource: 'ocr',
        amountConfirmed: true,
      })
      expect((await db.claims.get(claim.id))?.totalClaimed).toBe(2500000)
    })
  })

  it('document-ocr.review.other-candidate: the suggestions show the amount in use as pressed and label each one by its total label', async () => {
    const claim = await openInvoices()
    await seedDoc({
      claimId: claim.id,
      amount: 2718900,
      amountConfirmed: false,
      amountSource: 'ocr',
      ocrStatus: 'done',
      ocrCandidates: [
        { amount: 2718900, confidence: 'high' },
        { amount: 2500000, confidence: 'low' },
      ],
    })

    expect(await screen.findByRole('button', { name: '2.718.900 đ' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '2.500.000 đ' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('có nhãn tổng tiền')).toBeInTheDocument()
    expect(screen.getByText('không rõ nhãn')).toBeInTheDocument()
    expect(screen.getByText('Số tiền đọc được:')).toBeInTheDocument()
  })

  it('document-ocr.review.other-candidate: a read with no amount and no suggestion says so and asks for a typed amount', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: null, ocrStatus: 'done', ocrCandidates: [] })

    expect(await screen.findByText('Chưa đọc được tổng tiền, hãy nhập tay.')).toBeInTheDocument()
  })

  it('document-library.edit.low-resolution-mark: a low-resolution invoice shows "Ảnh có thể mờ" in its row', async () => {
    const claim = await openInvoices()
    await seedDoc({ claimId: claim.id, amount: 300000, amountConfirmed: true, amountSource: 'manual', lowResolution: true })
    await seedDoc({ claimId: claim.id, amount: 450000, amountConfirmed: true, amountSource: 'manual', lowResolution: false })

    const blurred = (await screen.findByText('300.000 đ')).closest('li') as HTMLElement
    expect(within(blurred).getByText('Ảnh có thể mờ')).toBeInTheDocument()
    const sharp = (await screen.findByText('450.000 đ')).closest('li') as HTMLElement
    expect(within(sharp).queryByText('Ảnh có thể mờ')).toBeNull()
  })

  it('document-library.add.low-resolution: an invoice picked under 1200 px is stored and the step says it may be unreadable', async () => {
    const claim = await openInvoices()
    const invoices = document.getElementById('claim-section-invoices') as HTMLElement
    const pick = invoices.querySelector('input[type="file"]:not([capture])') as HTMLInputElement
    fireEvent.change(pick, { target: { files: [pickedFile('small-hoadon.jpg')] } })

    expect(await screen.findByText('small-hoadon.jpg có thể không đủ rõ để đọc.')).toBeInTheDocument()
    await waitFor(async () => {
      const docs = (await db.documents.toArray()).filter((d) => d.claimId === claim.id)
      expect(docs).toMatchObject([{ category: 'invoice', lowResolution: true }])
    })
  })

  it('document-library.add.low-resolution: a photo under 1200 px taken on the first step says it may be unreadable', async () => {
    await seedClaim({ wizardStep: 0 })
    setRoute(`/claims/${(await db.claims.toArray())[0].id}/edit`)
    render(<ClaimWizard />)

    const picker = (await waitFor(() => {
      const el = document.querySelector('[data-testid="claim-pick"]') as HTMLInputElement | null
      expect(el).not.toBeNull()
      return el
    })) as HTMLInputElement
    fireEvent.change(picker, { target: { files: [pickedFile('small-receipt.jpg')] } })

    expect(await screen.findByText('small-receipt.jpg có thể không đủ rõ để đọc.')).toBeInTheDocument()
  })

  it('document-library.add.low-resolution: a picture under 1200 px attached to a requirement says it may be unreadable and marks its row', async () => {
    const claim = await seedClaim({ wizardStep: 4 })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)
    const row = await screen.findByRole('region', { name: 'Đơn thuốc hoặc sổ khám' })
    const input = row.querySelector<HTMLInputElement>('input[type="file"][capture]')
    fireEvent.change(input!, { target: { files: [pickedFile('small-rx.jpg')] } })

    expect(await within(row).findByText('small-rx.jpg có thể không đủ rõ để đọc.')).toBeInTheDocument()
    await waitFor(async () => {
      const docs = await db.documents.where('claimId').equals(claim.id).toArray()
      expect(docs).toMatchObject([{ category: 'prescription', lowResolution: true }])
    })
    expect(await within(row).findByText('Ảnh có thể mờ')).toBeInTheDocument()
  })
})

describe('claims.docs: documents step', () => {
  async function openDocuments(over: Partial<Claim> = {}) {
    const claim = await seedClaim({ wizardStep: 4, ...over })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)
    await screen.findByText(/chứng từ bắt buộc/)
    return claim
  }

  it('claims.docs.outpatient: the required list holds the prescription or medical book and the VAT invoice', async () => {
    await openDocuments()
    expect(await screen.findByText('Đơn thuốc hoặc sổ khám')).toBeInTheDocument()
    expect(screen.getByText('Hóa đơn tài chính (bản gốc hoặc hóa đơn điện tử PDF)')).toBeInTheDocument()
    expect(screen.getAllByText('Bắt buộc').length).toBeGreaterThanOrEqual(2)
  })

  it('claims.docs.breakdown-optional: the itemised bill is listed as optional, not required, even at a public facility above 1000000', async () => {
    await openDocuments({ flags: { publicFacility: true }, totalClaimed: 1200000 })
    const title = await screen.findByText('Bảng kê chi tiết')
    expect(title).toBeInTheDocument()
    expect(title.closest('li, article, section, div')?.textContent ?? '').not.toContain('Bắt buộc')
  })

  it('claims.docs.optical: the examination record, glasses prescription and invoice are required for an employee', async () => {
    await openDocuments({ type: 'optical' as ClaimType })
    expect(await screen.findByText('Sổ khám hoặc phiếu khám có chẩn đoán')).toBeInTheDocument()
    expect(screen.getByText('Đơn kính')).toBeInTheDocument()
  })

  it('claims.docs.progress: 2 of 2 required documents met shows "2/2 chứng từ bắt buộc"', async () => {
    const claim = await openDocuments()
    await seedDoc({ claimId: claim.id, category: 'invoice', amount: 300000, amountConfirmed: true, amountSource: 'manual' })
    await seedDoc({ claimId: claim.id, category: 'prescription' })
    await db.claims.update(claim.id, { totalClaimed: 300000 })

    expect(await screen.findByText('2/2 chứng từ bắt buộc')).toBeInTheDocument()
  })

  it('claims.docs.attach: a prescription attached to the claim meets its requirement and counts in the progress', async () => {
    const claim = await openDocuments()
    await seedDoc({ claimId: claim.id, category: 'prescription' })
    expect(await screen.findByText('1/2 chứng từ bắt buộc')).toBeInTheDocument()
  })

  it('claims.docs.optional: "Không có" marks an optional requirement as not applicable', async () => {
    const claim = await openDocuments()
    fireEvent.click(await (await screen.findAllByRole('button', { name: 'Không có' }))[0])
    await waitFor(async () => {
      expect((await db.claims.get(claim.id))?.notApplicable).toContain('common.invoice-breakdown')
    })
  })

  it('claims.invoice.person-name: the invoice card opened from the claim shows the insured person of the claim', async () => {
    const dependent = personOf({ fullName: 'Nguyễn Thị B', idNumber: '079192000123', address: 'Số 9 Phố Huế' })
    await db.persons.put(dependent)
    await openDocuments({ personId: dependent.id })

    fireEvent.click(await screen.findByRole('button', { name: 'Xuất hóa đơn' }))
    expect(await screen.findByText('Nguyễn Thị B')).toBeInTheDocument()
    expect(screen.getByText('Số 9 Phố Huế')).toBeInTheDocument()
    expect(screen.getByText('079192000123')).toBeInTheDocument()
  })

  it('claims.docs.attach: a need_info claim keeps its status when a document is attached from the row', async () => {
    const claim = await openDocuments({ status: 'need_info' })
    const row = await screen.findByRole('region', { name: 'Đơn thuốc hoặc sổ khám' })
    const input = row.querySelector<HTMLInputElement>('input[type="file"][capture]')
    fireEvent.change(input!, { target: { files: [pickedFile('rx.jpg')] } })

    await waitFor(async () => {
      const docs = await db.documents.where('claimId').equals(claim.id).toArray()
      expect(docs).toHaveLength(1)
    })
    expect((await db.claims.get(claim.id))?.status).toBe('need_info')
  })

  it('claims.docs.detach: a document outside every requirement is removed only after "Xóa" and nothing else is written', async () => {
    const claim = await openDocuments()
    const loose = await seedDoc({ claimId: claim.id, category: 'other', fileIds: [] })
    const others = await screen.findByRole('region', { name: 'Chứng từ khác trong hồ sơ' })
    fireEvent.click(within(others).getByRole('button', { name: /^Gỡ / }))
    const group = within(others).getByRole('group')
    fireEvent.click(within(group).getByRole('button', { name: 'Hủy' }))
    expect((await db.documents.get(loose.id))?.deleted).toBe(0)

    fireEvent.click(within(others).getByRole('button', { name: /^Gỡ / }))
    fireEvent.click(within(within(others).getByRole('group')).getByRole('button', { name: 'Xóa' }))
    await waitFor(async () => {
      expect(await db.documents.get(loose.id)).toMatchObject({ claimId: claim.id, deleted: 1 })
    })
  })
})

describe('claims.wizard.pages: pages of the claim on the check step', () => {
  it('claims.wizard.pages: removing a page after the inline confirmation deletes it and keeps the claim', async () => {
    const claim = await seedClaim({ wizardStep: 2 })
    const page = await seedDoc({ claimId: claim.id, category: 'prescription', ocrStatus: 'pending', fileIds: ['file-1'] })
    setRoute(`/claims/${claim.id}/edit`)
    render(<ClaimWizard />)

    expect(await screen.findByText('Chờ đọc')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Bỏ trang Đơn thuốc' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Bỏ trang Đơn thuốc' })).getByRole('button', { name: 'Xóa' }))

    await waitFor(async () => {
      expect(await db.documents.get(page.id)).toMatchObject({ claimId: claim.id, deleted: 1 })
    })
  })
})
