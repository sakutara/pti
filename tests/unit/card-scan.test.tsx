import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ocrModel, OCR_MODEL_BYTES } from '../../src/data/ocr-model'
import { cardImageFromPdf, CardPdfRefused, CARD_PDF_MAX_BYTES, readCardFields } from '../../src/data/card-scan'
import { pdfPageCount, renderPage } from '../../src/lib/pdf-read'
import { CardScan } from '../../src/ui/CardScan'

vi.mock('../../src/data/card-scan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/card-scan')>()),
  readCardFields: vi.fn(),
  cardImageFromPdf: vi.fn(),
}))
vi.mock('../../src/lib/pdf-read', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/pdf-read')>()),
  pdfPageCount: vi.fn(),
  renderPage: vi.fn(),
}))
vi.mock('../../src/data/ocr-model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/data/ocr-model')>()),
  initOcrModel: vi.fn(async () => {}),
}))

URL.createObjectURL = vi.fn(() => 'blob:x')
URL.revokeObjectURL = vi.fn()

// jsdom has no showModal/close behaviour for <dialog>: stub it the way a browser would.
beforeEach(() => {
  const proto = HTMLDialogElement.prototype
  proto.showModal = vi.fn(function (this: HTMLElement) {
    this.setAttribute('open', '')
  }) as unknown as HTMLDialogElement['showModal']
  proto.close = function (this: HTMLElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  } as HTMLDialogElement['close']
})

function pick(container: HTMLElement) {
  const input = container.querySelector('[data-testid="card-scan-pick"]') as HTMLInputElement
  const photo = new File(['x'], 'front.jpg', { type: 'image/jpeg' })
  Object.defineProperty(input, 'files', { value: [photo], configurable: true })
  fireEvent.change(input)
  return photo
}

function pickPdf(container: HTMLElement, size?: number) {
  const input = container.querySelector('[data-testid="card-scan-pick"]') as HTMLInputElement
  const pdf = new File(['%PDF-1.4'], 'e-card.pdf', { type: 'application/pdf' })
  if (size !== undefined) Object.defineProperty(pdf, 'size', { value: size })
  Object.defineProperty(input, 'files', { value: [pdf], configurable: true })
  fireEvent.change(input)
  return pdf
}

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })

beforeEach(() => {
  vi.mocked(readCardFields).mockReset()
  vi.mocked(cardImageFromPdf).mockReset()
  vi.mocked(pdfPageCount).mockReset()
  vi.mocked(renderPage).mockReset()
  vi.mocked(renderPage).mockImplementation(async () => jpeg())
})
afterEach(() => {
  ocrModel.value = { state: 'absent', loaded: 0, total: OCR_MODEL_BYTES }
})

describe('card-scan', () => {
  it('card-scan.front-only: offers the card front only, with no back side', () => {
    render(<CardScan fileId={null} onImage={vi.fn()} onFields={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Chụp thẻ' })).toBeInTheDocument()
    expect(screen.queryByText(/mặt sau/i)).toBeNull()
  })

  it('card-scan.pick-accepts-pdf: the pick input takes images and PDF, the camera input images only', () => {
    const { container } = render(<CardScan fileId={null} onImage={vi.fn()} onFields={vi.fn()} />)
    expect(container.querySelector('[data-testid="card-scan-pick"]')).toHaveAttribute('accept', 'image/*,application/pdf')
    expect(container.querySelector('[data-testid="card-scan-capture"]')).toHaveAttribute('accept', 'image/*')
  })

  it('card-scan.ocr.autofill: stores the photo, reads it and hands the fields to the form', async () => {
    ocrModel.value = { state: 'ready', loaded: OCR_MODEL_BYTES, total: OCR_MODEL_BYTES }
    vi.mocked(readCardFields).mockResolvedValue({ fullName: 'Nguyễn Văn A', cardNumber: 'PTI1234' })
    const onImage = vi.fn()
    const onFields = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={onFields} />)

    const photo = pick(container)

    await waitFor(() => expect(onFields).toHaveBeenCalledWith({ fullName: 'Nguyễn Văn A', cardNumber: 'PTI1234' }))
    expect(onImage).toHaveBeenCalledWith(photo)
    expect(screen.getByRole('status')).toHaveTextContent('Đã điền 2 mục từ thẻ')
  })

  it('card-scan.ocr.no-model: keeps the photo and offers the reading model instead of reading', async () => {
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={vi.fn()} />)

    pick(container)

    await waitFor(() => expect(onImage).toHaveBeenCalledTimes(1))
    expect(readCardFields).not.toHaveBeenCalled()
    expect(screen.getByText(/Tự điền từ ảnh thẻ cần bộ đọc chữ/)).toBeInTheDocument()
  })

  it('card-scan.pdf.one-page: a one-page PDF is stored as a JPEG and the PDF itself is never stored', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(1)
    vi.mocked(cardImageFromPdf).mockResolvedValue({ image: jpeg(), textLines: [] })
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={vi.fn()} />)

    const pdf = pickPdf(container)

    await waitFor(() => expect(onImage).toHaveBeenCalledTimes(1))
    expect(cardImageFromPdf).toHaveBeenCalledWith(pdf, 1)
    const stored = onImage.mock.calls[0][0] as File
    expect(stored.type).toBe('image/jpeg')
    expect(stored).not.toBe(pdf)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('card-scan.pdf.pages: a 3-page PDF opens at page 1 and only the page picked is stored', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(3)
    vi.mocked(cardImageFromPdf).mockResolvedValue({ image: jpeg(), textLines: [] })
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={vi.fn()} />)

    const pdf = pickPdf(container)

    await screen.findByRole('img', { name: 'Trang 1' })
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(screen.getByText('Trang 2 / 3')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dùng trang này' }))

    await waitFor(() => expect(onImage).toHaveBeenCalledTimes(1))
    expect(cardImageFromPdf).toHaveBeenCalledTimes(1)
    expect(cardImageFromPdf).toHaveBeenCalledWith(pdf, 2)
    expect(onImage.mock.calls[0][0].type).toBe('image/jpeg')
  })

  it('card-scan.pdf.cancel: Hủy stores nothing and the previous card stays', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(3)
    const onImage = vi.fn()
    const onFields = vi.fn()
    const { container } = render(<CardScan fileId="old-card" onImage={onImage} onFields={onFields} />)

    pickPdf(container)

    await screen.findByRole('img', { name: 'Trang 1' })
    const cancels = screen.getAllByRole('button', { name: 'Hủy' })
    fireEvent.click(cancels[cancels.length - 1])

    await waitFor(() => expect(screen.queryByText('Trang 1 / 3')).toBeNull())
    expect(cardImageFromPdf).not.toHaveBeenCalled()
    expect(onImage).not.toHaveBeenCalled()
    expect(onFields).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.refused: an encrypted, damaged or oversized PDF is refused with a reason and the previous card stays', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(1)
    vi.mocked(cardImageFromPdf).mockRejectedValue(new CardPdfRefused('encrypted'))
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId="old-card" onImage={onImage} onFields={vi.fn()} />)

    pickPdf(container)

    expect(await screen.findByRole('alert')).toHaveTextContent('PDF này có mật khẩu')
    expect(onImage).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.refused: a corrupt PDF is refused before any page is picked', async () => {
    vi.mocked(pdfPageCount).mockRejectedValue(new Error('Invalid PDF structure'))
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId="old-card" onImage={onImage} onFields={vi.fn()} />)

    pickPdf(container)

    expect(await screen.findByRole('alert')).toHaveTextContent('Không đọc được tệp PDF')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onImage).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.refused: a password-protected PDF is refused as encrypted', async () => {
    const password = Object.assign(new Error('No password given'), { name: 'PasswordException' })
    vi.mocked(pdfPageCount).mockRejectedValue(password)
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId="old-card" onImage={onImage} onFields={vi.fn()} />)

    pickPdf(container)

    expect(await screen.findByRole('alert')).toHaveTextContent('PDF này có mật khẩu')
    expect(onImage).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.refused: a PDF over 20 MB is refused before it is read', async () => {
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId="old-card" onImage={onImage} onFields={vi.fn()} />)

    pickPdf(container, CARD_PDF_MAX_BYTES + 1)

    expect(await screen.findByRole('alert')).toHaveTextContent('lớn hơn 20 MB')
    expect(pdfPageCount).not.toHaveBeenCalled()
    expect(onImage).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.text-layer: fields come from the page text and no reading model is needed', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(1)
    vi.mocked(cardImageFromPdf).mockResolvedValue({ image: jpeg(), textLines: ['Họ tên/Full name: NGUYỄN VĂN THẾ'] })
    const onImage = vi.fn()
    const onFields = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={onFields} />)

    pickPdf(container)

    await waitFor(() => expect(onFields).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Nguyễn Văn Thế' })))
    expect(readCardFields).not.toHaveBeenCalled()
    expect(onImage).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Tự điền từ ảnh thẻ cần bộ đọc chữ/)).toBeNull()
  })

  it('card-scan.pdf.scanned: a page without a text layer is read with VietOCR when the model is ready', async () => {
    ocrModel.value = { state: 'ready', loaded: OCR_MODEL_BYTES, total: OCR_MODEL_BYTES }
    vi.mocked(pdfPageCount).mockResolvedValue(1)
    vi.mocked(cardImageFromPdf).mockResolvedValue({ image: jpeg(), textLines: [] })
    vi.mocked(readCardFields).mockResolvedValue({ fullName: 'Nguyễn Văn A' })
    const onFields = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={vi.fn()} onFields={onFields} />)

    pickPdf(container)

    await waitFor(() => expect(onFields).toHaveBeenCalledWith({ fullName: 'Nguyễn Văn A' }))
    expect(readCardFields).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/jpeg' }))
  })

  it('card-scan.pdf.scanned-no-model: the image is stored, nothing is read and the model offer is shown', async () => {
    vi.mocked(pdfPageCount).mockResolvedValue(1)
    vi.mocked(cardImageFromPdf).mockResolvedValue({ image: jpeg(), textLines: [] })
    const onImage = vi.fn()
    const { container } = render(<CardScan fileId={null} onImage={onImage} onFields={vi.fn()} />)

    pickPdf(container)

    await waitFor(() => expect(onImage).toHaveBeenCalledTimes(1))
    expect(cardImageFromPdf).toHaveBeenCalledTimes(1)
    expect((onImage.mock.calls[0][0] as File).type).toBe('image/jpeg')
    expect(readCardFields).not.toHaveBeenCalled()
    expect(screen.getByText(/Tự điền từ ảnh thẻ cần bộ đọc chữ/)).toBeInTheDocument()
  })
})
