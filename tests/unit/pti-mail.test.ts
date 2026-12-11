import { describe, expect, it } from 'vitest'
import { parsePtiMail } from '../../src/domain/pti-mail'
import { htmlToText } from '../../src/lib/html-text'
import { CLAIM_NO, receivedHtml, receivedSubject, settlementHtml, settlementSubject } from '../fixtures/pti-mail'

describe('pti-email-updates parsing', () => {
  it('pti-email-updates.apply.received: reads a receipt notice', () => {
    expect(parsePtiMail(receivedSubject, htmlToText(receivedHtml()))).toEqual({
      kind: 'received',
      claimNo: CLAIM_NO,
      insuredName: 'NGUYEN VAN A',
      employeeCode: '10000001',
      noticeDate: '2026-11-04',
      incidentDate: '2026-11-02',
      claimed: null,
      paid: null,
    })
  })

  it('pti-email-updates.apply.approved: reads a settlement notice', () => {
    expect(parsePtiMail(settlementSubject, htmlToText(settlementHtml({ claimed: '2,500,000', paid: '2,000,000' })))).toMatchObject({
      kind: 'settlement',
      claimNo: CLAIM_NO,
      insuredName: 'NGUYEN VAN A',
      noticeDate: '2026-11-08',
      claimed: 2_500_000,
      paid: 2_000_000,
    })
  })

  it('reads the plain-text form with markdown table marks', () => {
    const text = `| Số hồ sơ bồi thường*/ID Claim:* | *${CLAIM_NO}* |\n| Tên người được bảo hiểm*/Insured* | *NGUYEN VAN A - 10000001* |\n| Số tiền yêu cầu*/Claimed Amount:* | *500,000 VND* |\n| Số tiền được chi trả*/Paid Amount:* | *500,000 VND* |`
    expect(parsePtiMail(settlementSubject, text)).toMatchObject({ kind: 'settlement', claimNo: CLAIM_NO, paid: 500_000 })
  })

  it('pti-email-updates.apply.unknown: another subject is unknown', () => {
    expect(parsePtiMail('PTI - Yêu cầu bổ sung hồ sơ', htmlToText(settlementHtml())).kind).toBe('unknown')
  })

  it('pti-email-updates.apply.unknown: a settlement without a paid amount is unknown', () => {
    const text = htmlToText(settlementHtml()).replace(/Paid Amount:\s*500,000 VND/, '')
    expect(parsePtiMail(settlementSubject, text).kind).toBe('unknown')
  })

  it('htmlToText drops styles and keeps cells apart', () => {
    const text = htmlToText('<style>p{}</style><table><tr><td>A</td><td>B</td></tr></table>')
    expect(text.replace(/\s+/g, ' ').trim()).toBe('A B')
  })
})
