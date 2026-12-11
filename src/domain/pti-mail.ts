/**
 * Reads the two claim notices PTI Care sends (openspec add-pti-email-updates, design "Mẫu thư thật"). Anything else,
 * or a notice missing a field the app needs, is `unknown`: the app never guesses a claim status.
 */
export type PtiNoticeKind = 'received' | 'settlement' | 'unknown'

export interface PtiNotice {
  kind: PtiNoticeKind
  claimNo: string | null
  insuredName: string | null
  employeeCode: string | null
  /** YYYY-MM-DD: the day PTI received the documents, or the day of the settlement notice. */
  noticeDate: string | null
  /** YYYY-MM-DD, receipt notices only. */
  incidentDate: string | null
  /** Whole VND, settlement notices only. */
  claimed: number | null
  paid: number | null
}

const DATE = String.raw`(\d{2})\/(\d{2})\/(\d{4})`

function date(text: string, label: string): string | null {
  const m = new RegExp(`${label}\\s*:?\\s*${DATE}`, 'i').exec(text)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

function amount(text: string, label: string): number | null {
  const m = new RegExp(`${label}\\s*:?\\s*([0-9][0-9.,]*)\\s*VND`, 'i').exec(text)
  return m ? Number(m[1].replace(/[.,]/g, '')) : null
}

export function parsePtiMail(subject: string, body: string): PtiNotice {
  // The plain-text form marks bold with * and table cells with |.
  const text = body.replace(/[*|]/g, ' ').replace(/\s+/g, ' ')
  const title = subject.toUpperCase()
  const kind: PtiNoticeKind = title.includes('NOTICE OF CLAIM SETTLEMENT')
    ? 'settlement'
    : title.includes('NOTIFICATION OF RECEIVING CLAIM DOCUMENT')
      ? 'received'
      : 'unknown'

  const claimNo = /ID Claim\s*:?\s*(\d{4,}\/[A-Z0-9./-]+\/\d{4})/i.exec(text)?.[1] ?? null
  const insured = /\/\s*Insured\s*:?\s*([^\d:/]{2,80}?)\s*-\s*(\d{4,})/i.exec(text)
  const notice: PtiNotice = {
    kind,
    claimNo,
    insuredName: insured?.[1].trim() ?? null,
    employeeCode: insured?.[2] ?? null,
    noticeDate:
      kind === 'received' ? date(text, 'received your claim document on') : date(text, 'Ngày thông báo\\s*/\\s*Date'),
    incidentDate: kind === 'received' ? date(text, 'Date of incident') : null,
    claimed: kind === 'settlement' ? amount(text, 'Claimed Amount') : null,
    paid: kind === 'settlement' ? amount(text, 'Paid Amount') : null,
  }

  const complete =
    notice.claimNo !== null &&
    notice.insuredName !== null &&
    (kind === 'received' ? notice.incidentDate !== null : notice.claimed !== null && notice.paid !== null)
  return kind !== 'unknown' && complete ? notice : { ...notice, kind: 'unknown' }
}
