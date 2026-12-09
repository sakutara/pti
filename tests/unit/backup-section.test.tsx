import { render, screen, fireEvent, waitFor } from '@testing-library/preact'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { db } from '../../src/db/db'
import { BackupSection, requestBackupFocus } from '../../src/ui/BackupSection'
import { exportBackup, importBackup } from '../../src/data/backup'
import { cleanupDocuments, grantCleanupConsent } from '../../src/data/document-cleanup'

vi.mock('../../src/data/backup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/backup')>()
  return {
    ...actual,
    exportBackup: vi.fn(actual.exportBackup),
    importBackup: vi.fn(actual.importBackup),
  }
})

vi.mock('../../src/data/document-cleanup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/document-cleanup')>()
  return { ...actual, cleanupDocuments: vi.fn(actual.cleanupDocuments) }
})

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL

beforeEach(async () => {
  await db.settings.clear()
  URL.createObjectURL = vi.fn(() => 'blob:test-url')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
  vi.restoreAllMocks()
})

describe('ui.backup-section', () => {
  it('ui.backup-section.render: renders no missing translation markers', async () => {
    const { container } = render(<BackupSection />)
    expect(screen.getByRole('heading', { name: 'Sao lưu và khôi phục' })).toBeInTheDocument()
    await waitFor(() => expect(container.textContent).toContain('Chưa sao lưu lần nào'))
    expect(container.textContent).not.toContain('⟦')
  })

  it('backup.export.warning: tells the user the file holds health and personal data after export', async () => {
    render(<BackupSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu' }))

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('sức khỏe')
    expect(status).toHaveTextContent('cất ở nơi an toàn')
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-url')
  })

  it('backup.export.warning: records lastBackupAt in settings after export', async () => {
    render(<BackupSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu' }))

    await screen.findByRole('status')
    const row = await db.settings.get('lastBackupAt')
    expect(typeof row?.value).toBe('number')
  })

  it('backup.export.error: shows an alert when the backup file cannot be created', async () => {
    vi.mocked(exportBackup).mockRejectedValueOnce(new Error('disk full'))
    render(<BackupSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Không tạo được file sao lưu')
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('backup.storage.last-export: shows the date of the last export as dd/MM/yyyy', async () => {
    await db.settings.put({
      key: 'lastBackupAt',
      value: new Date(2026, 10, 20, 10, 0).getTime(),
      updatedAt: 0,
    })
    render(<BackupSection />)
    expect(await screen.findByText('Sao lưu gần nhất: 20/11/2026')).toBeInTheDocument()
  })

  it('backup.storage.persist: shows the persisted storage result from settings', async () => {
    await db.settings.put({ key: 'persisted', value: true, updatedAt: 0 })
    render(<BackupSection />)
    expect(await screen.findByText('Bộ nhớ được giữ lâu dài')).toBeInTheDocument()
  })

  it('backup.storage.persist: warns when storage is not persisted', async () => {
    await db.settings.put({ key: 'persisted', value: false, updatedAt: 0 })
    render(<BackupSection />)
    expect(await screen.findByText('Trình duyệt có thể xóa dữ liệu khi thiếu bộ nhớ')).toBeInTheDocument()
  })

  it('backup.import.corrupt: shows the corrupt-file alert for a file that is not a zip', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(<BackupSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Khôi phục' }))

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).toHaveAttribute('accept', '.ptibackup,application/zip')
    const file = new File(['not a zip'], 'broken.ptibackup', { type: 'application/zip' })
    fireEvent.change(input, { target: { files: [file] } })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('File sao lưu bị hỏng')
  })
})

const DAY_MS = 24 * 60 * 60 * 1000

/** Two old documents with no claim, one byte each in its own file. */
async function seedTwoUnusedDocuments() {
  const old = Date.now() - 2 * DAY_MS
  for (const n of [1, 2]) {
    await db.documents.put({
      id: `doc-${n}`, personId: 'person-holder', claimId: null, category: 'invoice', fileIds: [`file-${n}`],
      docDate: '2026-11-20', amount: 300000, amountSource: 'manual', amountConfirmed: true, ocrStatus: 'none',
      ocrText: null, ocrCandidates: [], lowResolution: false, createdAt: 1, updatedAt: old, deleted: 0,
    })
    await db.files.put({
      id: `file-${n}`, ownerType: 'document', ownerId: `doc-${n}`, kind: 'document', mime: 'image/jpeg',
      blob: new Blob(['x']), bytes: 1, sha256: 'abc', createdAt: 1, updatedAt: 1, deleted: 0,
    })
  }
}

describe('document-library cleanup in Tài khoản', () => {
  beforeEach(async () => {
    await db.documents.clear()
    await db.files.clear()
    await db.outbox.clear()
    vi.mocked(importBackup).mockResolvedValue({ imported: 0 })
  })

  it('document-library.cleanup.log: shows the last cleanup date and count in the storage section', async () => {
    await db.settings.put({
      key: 'cleanup.last', value: { at: new Date(2026, 11, 9, 8, 0).getTime(), count: 3 }, updatedAt: 0,
    })
    render(<BackupSection />)
    expect(await screen.findByText('Lần tự dọn gần nhất: 09/12/2026 · 3 chứng từ')).toBeInTheDocument()
  })

  it('document-library.cleanup.log: hides the cleanup line before the first cleanup', async () => {
    const { container } = render(<BackupSection />)
    await waitFor(() => expect(container.textContent).toContain('Chưa sao lưu lần nào'))
    expect(container.textContent).not.toContain('Lần tự dọn gần nhất')
  })

  it('document-library.cleanup.after-restore: with consent, restore deletes the unused documents and says so', async () => {
    await grantCleanupConsent(db, 1)
    await seedTwoUnusedDocuments()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(<BackupSection />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['zip'], 'a.ptibackup')] } })

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Đã tự xóa 2 chứng từ cũ không thuộc hồ sơ nào.')
    expect((await db.documents.get('doc-1'))?.deleted).toBe(1)
    expect((await db.documents.get('doc-2'))?.deleted).toBe(1)
    expect((await db.files.get('file-1'))?.bytes).toBe(0)
  })

  it('document-library.cleanup.after-restore: without consent, restore deletes nothing and points to Trang chủ', async () => {
    await seedTwoUnusedDocuments()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(<BackupSection />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['zip'], 'a.ptibackup')] } })

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Có 2 chứng từ cũ không thuộc hồ sơ nào; xem Trang chủ.')
    expect((await db.documents.get('doc-1'))?.deleted).toBe(0)
    expect((await db.documents.get('doc-2'))?.deleted).toBe(0)
    expect((await db.files.get('file-1'))?.bytes).toBe(1)
  })

  it('document-library.cleanup.after-restore: a cleanup error never makes the restore report a failure', async () => {
    vi.mocked(cleanupDocuments).mockRejectedValueOnce(new Error('boom'))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(<BackupSection />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['zip'], 'a.ptibackup')] } })

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Đã khôi phục 0 bản ghi')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ui.backup-section.focus: requestBackupFocus scrolls the backup section into view once it mounts', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    requestBackupFocus()
    const { container } = render(<BackupSection />)
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1))
    expect(scroll.mock.instances[0]).toBe(container.querySelector('section'))
  })
})
