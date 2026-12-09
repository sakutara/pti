import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../src/lib/pdf-read'
import { PdfPagePicker } from '../../src/ui/PdfPagePicker'

vi.mock('../../src/lib/pdf-read', () => ({ renderPage: vi.fn() }))

URL.createObjectURL = vi.fn(() => 'blob:picker')
URL.revokeObjectURL = vi.fn()

const pdf = () => new Blob(['%PDF'], { type: 'application/pdf' })

// jsdom has no showModal/close behaviour for <dialog>: stub it the way a browser would (open attribute + close event).
beforeEach(() => {
  const proto = (globalThis.HTMLDialogElement ?? HTMLElement).prototype as HTMLDialogElement
  proto.showModal = vi.fn(function (this: HTMLElement) {
    this.setAttribute('open', '')
  }) as unknown as HTMLDialogElement['showModal']
  proto.close = function (this: HTMLElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  } as HTMLDialogElement['close']

  vi.mocked(renderPage).mockImplementation(async (_file, n) => new Blob([`page ${n}`], { type: 'image/jpeg' }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('card-scan.pdf pages', () => {
  it('card-scan.pdf.pages: opens on page 1 of 3, moves to page 2 and picks only page 2', async () => {
    const onPick = vi.fn()
    const onCancel = vi.fn()
    render(<PdfPagePicker file={pdf()} pages={3} opener={null} onPick={onPick} onCancel={onCancel} />)

    expect(screen.getByText('Trang 1 / 3')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('img', { name: 'Trang 1' })).toBeTruthy())
    expect(renderPage).toHaveBeenCalledWith(expect.any(Blob), 1, 1600)

    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }))
    expect(screen.getByText('Trang 2 / 3')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('img', { name: 'Trang 2' })).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Dùng trang này' }))
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(2)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.pages: focus lands on "Dùng trang này" when the chooser opens', () => {
    render(<PdfPagePicker file={pdf()} pages={3} opener={null} onPick={vi.fn()} onCancel={vi.fn()} />)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Dùng trang này' }))
  })
})

describe('card-scan.pdf cancel', () => {
  it('card-scan.pdf.cancel: "Hủy" calls onCancel and never onPick', () => {
    const onPick = vi.fn()
    const onCancel = vi.fn()
    render(<PdfPagePicker file={pdf()} pages={3} opener={null} onPick={onPick} onCancel={onCancel} />)

    fireEvent.click(screen.getAllByRole('button', { name: 'Hủy' })[0])
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('card-scan.pdf.cancel: Esc is Hủy and returns focus to the opener', () => {
    const onPick = vi.fn()
    const onCancel = vi.fn()
    const opener = document.createElement('button')
    opener.textContent = 'Chọn ảnh'
    document.body.append(opener)
    opener.focus()

    const { container } = render(
      <PdfPagePicker file={pdf()} pages={3} opener={opener} onPick={onPick} onCancel={onCancel} />,
    )
    const dialog = container.querySelector('dialog') ?? document.querySelector('dialog')
    expect(dialog).toBeTruthy()
    fireEvent(dialog as HTMLDialogElement, new Event('cancel', { cancelable: true }))

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})

describe('card-scan.pdf a11y', () => {
  it('card-scan.pdf.a11y: previous, next, pick and cancel are buttons with names; page image has alt "Trang {n}"', async () => {
    render(<PdfPagePicker file={pdf()} pages={3} opener={null} onPick={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Trang sau' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dùng trang này' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Hủy' }).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.getByRole('img', { name: 'Trang 1' })).toBeTruthy())
  })
})
