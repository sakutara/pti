import { render } from '@testing-library/preact'
import { describe, expect, it } from 'vitest'
import { t, MISSING } from '../../src/i18n'
import { vi as messages } from '../../src/i18n/vi'

// Shared helper: later page tests reuse this to assert no missing-key marker leaked into the DOM.
export function expectNoMissing(container: Element): void {
  expect(container.textContent ?? '').not.toContain(MISSING)
}

describe('app-shell.i18n', () => {
  it('app-shell.i18n.no-missing-keys: resolves a flat key', () => {
    expect(t('nav.home')).toBe('Trang chủ')
  })

  it('app-shell.i18n.no-missing-keys: substitutes named placeholders', () => {
    expect(t('home.tier', { tier: 2 })).toBe('Hạng 2')
  })

  it('app-shell.i18n.no-missing-keys: missing key returns the missing-key marker', () => {
    expect(t('nope')).toBe('⟦nope⟧')
  })

  it('app-shell.i18n.no-missing-keys: every message value is a non-empty string', () => {
    const entries = Object.entries(messages)
    expect(entries.length).toBeGreaterThan(0)
    for (const [key, value] of entries) {
      expect(typeof value, key).toBe('string')
      expect(value.trim(), key).not.toBe('')
    }
  })

  it('claims.check.deadline: remaining days text matches the spec', () => {
    expect(t('check.deadline.remaining', { days: 45, deadline: '10/01/2027' })).toBe(
      'Còn 45 ngày để nộp hồ sơ (hạn 10/01/2027)',
    )
  })

  it('claims.check.deadline-passed: passed deadline names the date it passed', () => {
    expect(t('check.deadline.passed', { deadline: '01/10/2026' })).toContain('01/10/2026')
  })

  it('claims.check.child-age: warning states the insured age limit', () => {
    expect(t('check.childAge', { maxAge: 25 })).toContain('25 tuổi')
  })

  it('claims.check.invoice-date: says to add the slip of the actual treatment date', () => {
    expect(t('check.invoiceDate')).toContain('ngày điều trị thực tế')
  })

  it('claims.check.not-covered: names the tier and the benefit', () => {
    expect(t('check.notCovered', { tier: 2, category: 'thai sản' })).toBe('Hạng 2 không có quyền lợi thai sản')
  })

  it('claims.check.direct-billing-hint: mentions the card and ID instead of paying', () => {
    const text = t('check.directBillingHint', { service: 'ngoại trú' })
    expect(text).toContain('ngoại trú')
    expect(text).toContain('thẻ')
    expect(text).toContain('trả trước')
  })

  it('claim-tracking.timeline.amounts: shows requested, approved and difference amounts', () => {
    expect(t('claim.amount.claimed', { amount: '750.000 đ' })).toBe('Yêu cầu 750.000 đ')
    expect(t('claim.amount.approved', { amount: '500.000 đ' })).toBe('Được duyệt 500.000 đ')
    expect(t('claim.amount.difference', { amount: '250.000 đ' })).toBe('Chênh lệch 250.000 đ')
  })

  it('claims.check: every check code has a message', () => {
    const codes = [
      'check.deadline.remaining',
      'check.deadline.passed',
      'check.invoiceDate',
      'check.childAge',
      'check.cardInvalid',
      'check.notCovered',
      'check.blacklisted',
      'check.directBillingHint',
    ]
    for (const code of codes) expect(messages, code).toHaveProperty(code)
  })

  it('claim-submission.send: every send error code has a message, and saveFailed says the email was sent', () => {
    const codes = [
      'send.offline',
      'send.notConnected',
      'send.tokenExpired',
      'send.failed',
      'send.invalidMessage',
      'send.inProgress',
      'send.notReady',
      'send.saveFailed',
      'send.alreadySent',
    ]
    for (const code of codes) expect(messages, code).toHaveProperty(code)
    expect(t('send.saveFailed')).toContain('đã được gửi')
    expect(t('send.saveFailed')).toContain('Đừng gửi lại')
  })

  it('claims.wizard: every claim-domain error code has a message', () => {
    const codes = [
      'error.statusTransitionInvalid',
      'error.amountRequired',
      'error.amountInvalid',
      'error.amountTooHigh',
      'error.reasonRequired',
      'error.recipientMissing',
      'error.claimNotFound',
      'error.claimTypeInvalid',
      'error.opticalEmployeeOnly',
      'error.personNotFound',
      'error.dateInvalid',
      'error.daysOffInvalid',
      'error.wizardStepInvalid',
      'error.documentNotFound',
      'error.documentInClaim',
      'error.documentOtherPerson',
      'error.documentNotInClaim',
      'error.notDraft',
    ]
    for (const code of codes) expect(messages, code).toHaveProperty(code)
  })

  it('claims.form: every missing-field key of claim-form.ts has a label', () => {
    const keys = [
      'reason',
      'visitDate',
      'facilityName',
      'diagnosis',
      'patientName',
      'patientDob',
      'patientTier',
      'policyholderName',
      'contractCode',
      'patientPhone',
      'employeeName',
      'employeeCode',
      'jobTitle',
      'employeeEmail',
      'bank',
      'invoices',
      'unconfirmedInvoices',
    ]
    for (const key of keys) expect(messages, key).toHaveProperty(`claim.missing.${key}`)
  })

  it('app-shell.i18n.no-missing-keys: rendered strings contain no missing-key marker', () => {
    const { container } = render(
      <nav>
        <span>{t('nav.home')}</span>
        <span>{t('nav.claims')}</span>
        <span>{t('nav.facilities')}</span>
        <span>{t('nav.account')}</span>
        <p>{t('home.tier', { tier: 1 })}</p>
        <p>{t('home.openClaims', { count: 3 })}</p>
      </nav>,
    )
    expectNoMissing(container)
  })

  it('app-shell.i18n.no-missing-keys: new claim detail, undo, outcome and supplement strings are exact', () => {
    expect(t('claim.detail.rejectReason')).toBe('Lý do từ chối')
    expect(t('claim.detail.request')).toBe('PTI yêu cầu bổ sung')
    expect(t('claim.detail.reapply')).toBe('Sửa và nộp lại')
    expect(t('claim.undo.action')).toBe('Sửa kết quả')
    expect(t('claim.undo.confirm', { current: 'Từ chối', previous: 'Đã gửi' })).toBe(
      'Hoàn tác "Từ chối", quay về "Đã gửi"?',
    )
    expect(t('claim.undo.yes')).toBe('Hoàn tác')
    expect(t('claim.outcome.request')).toBe('Nội dung PTI yêu cầu bổ sung (không bắt buộc)')
    expect(t('claim.supplement.label')).toBe('Thông tin bổ sung (gửi kèm trong email)')
    expect(t('claim.supplement.typeLocked')).toBe('Loại hồ sơ không đổi được khi bổ sung.')
    expect(t('claim.supplement.longText')).toBe('Văn bản dài, nên gửi qua Gmail')
    expect(t('claim.review.reapplyNote')).toBe('Nộp lại: gửi đầy đủ giấy yêu cầu và chứng từ.')
    expect(t('claim.reapply.noteEvent')).toBe('Mở lại để nộp lại')
    expect(t('error.undoUnavailable')).toBe('Không hoàn tác được kết quả này.')
    expect(t('error.claimSent')).toBe('Hồ sơ đã từng gửi nên không xóa được.')
  })

  it('app-shell.i18n.no-missing-keys: changed review and need-info strings are exact', () => {
    expect(t('claim.review.noNewPhotos')).toBe('Thêm ảnh mới hoặc viết thông tin bổ sung')
    expect(t('claim.needInfoNote')).toBe(
      'Hồ sơ đang cần bổ sung: sửa được thông tin (trừ loại hồ sơ) và thêm chứng từ, trạng thái giữ nguyên.',
    )
  })

  it('app-shell.i18n.no-missing-keys: claims-active-docs strings (W1-W7) and error codes are exact', () => {
    const expected: Record<string, string> = {
      // W1 claim list chips and archived badge
      'claim.group.active': 'Đang hoạt động',
      'claim.group.rejected': 'Bị từ chối',
      'claim.archived.label': 'Đã lưu trữ',
      'claim.archived.on': 'Đã lưu trữ ngày {date}',
      // W2 end actions, archive/delete confirms, archived documents heading, draft delete
      'claim.end.archive': 'Lưu trữ hồ sơ',
      'claim.end.delete': 'Xóa hồ sơ',
      'claim.end.archiveYes': 'Lưu trữ',
      'claim.end.archiveConfirm':
        'Xóa {count} chứng từ và tệp đã dựng ({size}), chỉ giữ thông tin hồ sơ và dòng thời gian. Không khôi phục được, kể cả từ bản sao lưu.',
      'claim.end.deleteYes': 'Xóa hẳn',
      'claim.end.deleteConfirm': 'Xóa hẳn hồ sơ này, dòng thời gian và {count} chứng từ ({size}). Không khôi phục được.',
      'claim.end.rejectedNote': 'Hồ sơ sẽ không nộp lại được nữa.',
      'claim.docs.archivedTitle': 'Chứng từ (đã xóa ảnh khi lưu trữ)',
      'claim.list.deleteDraftWithDocs':
        'Xóa hồ sơ nháp này cùng {count} chứng từ ({size})? Ảnh đã chụp sẽ bị xóa, không khôi phục được.',
      'claim.list.deleteDraftNoDocs': 'Xóa hồ sơ nháp này? Không khôi phục được.',
      // W3 document viewer
      'documents.viewer.counter': 'Trang {n} / {total} · CT {doc} / {docs}',
      'documents.viewer.previous': 'Trang trước',
      'documents.viewer.next': 'Trang sau',
      'documents.viewer.open': 'Xem {name}',
      'documents.viewer.unreadable': 'Không mở được trang này.',
      // W4 check step: pages, invoices
      'claim.pages.removeConfirm': 'Xóa trang này khỏi hồ sơ?',
      'claim.invoices.delete': 'Xóa hóa đơn',
      'claim.invoices.candidates': 'Số tiền đọc được:',
      'claim.invoices.candidateLabeled': 'có nhãn tổng tiền',
      'claim.invoices.candidateUnlabeled': 'không rõ nhãn',
      'claim.invoices.dateLabel': 'Ngày hóa đơn {n}',
      // W5 cleanup notices, W6 cleanup log
      'documents.cleanup.title': 'Chứng từ cũ không thuộc hồ sơ nào',
      'documents.cleanup.body':
        'Có {count} chứng từ cũ không thuộc hồ sơ nào ({size}). Ứng dụng sẽ tự xóa chúng; đã xóa thì không khôi phục được.',
      'documents.cleanup.backup': 'Sao lưu trước',
      'documents.cleanup.deleteNow': 'Xóa ngay',
      'documents.cleanup.removedNotice': 'Đã tự xóa {count} chứng từ cũ không thuộc hồ sơ nào.',
      'documents.cleanup.restorePending': 'Có {count} chứng từ cũ không thuộc hồ sơ nào; xem Trang chủ.',
      'documents.cleanup.log': 'Lần tự dọn gần nhất: {date} · {count} chứng từ',
      // W7 PDF page picker for card scan
      'cardScan.pdf.title': 'Chọn trang có thẻ',
      'cardScan.pdf.hint': 'Có thể chọn ảnh hoặc tệp PDF thẻ điện tử.',
      'cardScan.pdf.use': 'Dùng trang này',
      'cardScan.pdf.counter': 'Trang {n} / {total}',
      'cardScan.pdf.alt': 'Trang {n}',
      // Error codes (new in this change)
      'error.claimArchived': 'Hồ sơ đã lưu trữ nên không sửa được.',
      'error.claimNotCompleted': 'Chỉ lưu trữ được hồ sơ đã chi trả hoặc đã bị từ chối.',
    }
    for (const [key, value] of Object.entries(expected)) {
      expect(messages, key).toHaveProperty([key])
      expect(messages[key as keyof typeof messages], key).toBe(value)
    }
  })
})
