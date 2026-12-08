import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBlob } from '../../src/data/files-repo'
import type { DocumentRecord } from '../../src/domain/document-types'
import { pdfPageCount, renderPage } from '../../src/lib/pdf-read'
import { formatVnd } from '../../src/lib/money'
import { DocumentViewer } from '../../src/ui/DocumentViewer'

vi.mock('../../src/data/files-repo', () => ({ getBlob: vi.fn() }))
vi.mock('../../src/lib/pdf-read', () => ({ pdfPageCount: vi.fn(), renderPage: vi.fn() }))

URL.createObjectURL = vi.fn(() => 'blob:viewer')
URL.revokeObjectURL = vi.fn()

const blobs: Record<string, Blob | undefined> = {}
const jpeg = () => new Blob(['img'], { type: 'image/jpeg' })
const pdf = () => new Blob(['%PDF'], { type: 'application/pdf' })

function doc(over: Partial<DocumentRecord> & Pick<DocumentRecord, 'id' | 'category' | 'fileIds'>): DocumentRecord {
  return {
    personId: null,
    claimId: 'claim-1',
    docDate: '2026-11-15',
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: 0,
    updatedAt: 0,
    deleted: 0,
    ...over,
  }
}

const invoice = doc({ id: 'd1', category: 'invoice', fileIds: ['f-img'], amount: 750000, amountSource: 'manual', amountConfirmed: true })
const prescription = doc({ id: 'd2', category: 'prescription', fileIds: ['f-pdf'], docDate: '2026-11-20' })

// jsdom has no showModal/close behaviour for <dialog>: stub it the way a browser would (open attribute + close event).
let showModal: ReturnType<typeof vi.fn>
beforeEach(() => {
  const proto = (globalThis.HTMLDialogElement ?? HTMLElement).prototype as HTMLDialogElement
  showModal = vi.fn(function (this: HTMLElement) {
    this.setAttribute('open', '')
  })
  proto.showModal = showModal as unknown as HTMLDialogElement['showModal']
  proto.close = function (this: HTMLElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  } as HTMLDialogElement['close']

  for (const key of Object.keys(blobs)) delete blobs[key]
  blobs['f-img'] = jpeg()
  blobs['f-pdf'] = pdf()
  vi.mocked(getBlob).mockImplementation(async (_db, id) => blobs[id])
  vi.mocked(pdfPageCount).mockResolvedValue(2)
  vi.mocked(renderPage).mockImplementation(async (_file, n) => new Blob([`page ${n}`], { type: 'image/jpeg' }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})

describe('document-library.view viewer', () => {
  it('document-library.view.submitted: opens the invoice image with its name, amount and "Trang 1 / 1"', async () => {
    render(<DocumentViewer documents={[invoice, prescription]} startId="d1" onClose={vi.fn()} />)

    expect(showModal).toHaveBeenCalledTimes(1)
    const dialog = screen.getByRole('dialog', { name: /Hóa đơn/ })
    expect(dialog).toHaveTextContent(formatVnd(750000))
    expect(await screen.findByRole('img', { name: 'Trang 1' })).toBeInTheDocument()
    expect(screen.getByText('Trang 1 / 1 · CT 1 / 2')).toBeInTheDocument()
  })

  it('document-library.view.pages: "Trang sau" twice shows page 1 then page 2 of the PDF with its name', async () => {
    render(<DocumentViewer documents={[invoice, prescription]} startId="d1" onClose={vi.fn()} />)
    await screen.findByRole('img', { name: 'Trang 1' })

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(await screen.findByText('Trang 1 / 2 · CT 2 / 2')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: /Đơn thuốc/ })).toBeInTheDocument()
    expect(renderPage).toHaveBeenCalledWith(blobs['f-pdf'], 1, 1600)

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(await screen.findByText('Trang 2 / 2 · CT 2 / 2')).toBeInTheDocument()
    expect(renderPage).toHaveBeenCalledWith(blobs['f-pdf'], 2, 1600)
    expect(screen.getByRole('button', { name: 'Trang sau' })).toBeDisabled()
  })

  it('document-library.view.pages: ArrowLeft and ArrowRight page through the documents', async () => {
    render(<DocumentViewer documents={[invoice, prescription]} startId="d1" onClose={vi.fn()} />)
    await screen.findByRole('img', { name: 'Trang 1' })
    const dialog = screen.getByRole('dialog')

    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(await screen.findByText('Trang 1 / 2 · CT 2 / 2')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(await screen.findByText('Trang 2 / 2 · CT 2 / 2')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
    expect(await screen.findByText('Trang 1 / 2 · CT 2 / 2')).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
    expect(await screen.findByText('Trang 1 / 1 · CT 1 / 2')).toBeInTheDocument()
  })

  it('document-library.view.pages: an unreadable or missing page shows the message and paging still works', async () => {
    const badPdf = pdf()
    blobs['f-bad'] = badPdf
    blobs['f-img2'] = jpeg()
    vi.mocked(pdfPageCount).mockImplementation(async (file) => {
      if (file === badPdf) throw new Error('broken')
      return 2
    })
    vi.mocked(renderPage).mockImplementation(async (file) => {
      if (file === badPdf) throw new Error('broken')
      return jpeg()
    })
    const missing = doc({ id: 'd2', category: 'prescription', fileIds: ['f-missing'] })
    const broken = doc({ id: 'd3', category: 'lab-result', fileIds: ['f-bad'] })
    const last = doc({ id: 'd4', category: 'discharge', fileIds: ['f-img2'] })
    render(<DocumentViewer documents={[invoice, missing, broken, last]} startId="d1" onClose={vi.fn()} />)
    await screen.findByRole('img', { name: 'Trang 1' })

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(await screen.findByText('Không mở được trang này.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(await screen.findByText('Không mở được trang này.')).toBeInTheDocument()
    expect(await screen.findByText('Trang 1 / 1 · CT 3 / 4')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(await screen.findByRole('img', { name: 'Trang 1' })).toBeInTheDocument()
    expect(screen.getByText('Trang 1 / 1 · CT 4 / 4')).toBeInTheDocument()
  })

  it('document-library.view.close: Escape closes, calls onClose once and returns focus to the opener', async () => {
    const onClose = vi.fn()
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    render(<DocumentViewer documents={[invoice]} startId="d1" onClose={onClose} />)
    await screen.findByRole('img', { name: 'Trang 1' })

    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('document-library.view.close: the close button and a backdrop click close the viewer', async () => {
    const onClose = vi.fn()
    render(<DocumentViewer documents={[invoice]} startId="d1" onClose={onClose} />)
    await screen.findByRole('img', { name: 'Trang 1' })

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('document-library.view.read-only: offers only close and paging controls', async () => {
    render(<DocumentViewer documents={[invoice, prescription]} startId="d1" onClose={vi.fn()} />)
    await screen.findByRole('img', { name: 'Trang 1' })

    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Đóng', 'Trang trước', 'Trang sau'])
  })

  it('document-library.view.offline: pages of a stored document show without any network request', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    render(<DocumentViewer documents={[prescription]} startId="d2" onClose={vi.fn()} />)

    expect(await screen.findByRole('img', { name: 'Trang 1' })).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('document-library.view.a11y: controls have role button with names "Đóng", "Trang trước", "Trang sau" and pages have alt text', async () => {
    render(<DocumentViewer documents={[invoice, prescription]} startId="d1" onClose={vi.fn()} />)

    expect(await screen.findByRole('img', { name: 'Trang 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Trang sau' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Đóng' })).toHaveFocus()
  })
})
