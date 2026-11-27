// Derives the claim fields (type, dates, facility, diagnosis, reason, days off, flags) from the text of all pages of
// one claim. Pure: no DB, no DOM. Labels are matched on folded text, values are taken from the original line.
import { foldVi } from '../lib/text'
import { datesIn } from './card-ocr'
import type { DocCategory } from './document-types'
import type { ClaimFlags, ClaimType } from './claim-types'
import type { Facility } from './facilities-schema'
import { extractDate } from './receipt-date'

/** One read page: its category (after classification) and recognised lines. */
export interface ExtractInput {
  id: string
  category: DocCategory
  lines: string[]
  /** YYYY-MM-DD, or null to read the date from the lines. */
  docDate: string | null
}

/** What the claim can be pre-filled with. Every field is null (or false/empty) when the pages do not say. */
export interface ClaimSuggestion {
  type: ClaimType
  /** YYYY-MM-DD */
  treatmentDate: string | null
  admissionDate: string | null
  dischargeDate: string | null
  facilityId: string | null
  facilityName: string | null
  diagnosis: string | null
  reason: string | null
  daysOff: number | null
  /** Only the situations that apply are set to true. */
  flags: ClaimFlags
}

/** Diagnosis is read from the most telling page first. Other pages come after these, in their own order. */
const DIAGNOSIS_RANK: readonly DocCategory[] = ['discharge', 'medical-record', 'prescription', 'dental-record']

const INVOICE_CATEGORIES: readonly DocCategory[] = ['invoice', 'invoice-breakdown']

const MATERNITY = /san khoa|sinh mo|sinh thuong|de thuong|mo lay thai/
const DENTAL = /nha khoa|sau rang|tuy rang|nho rang|tram rang|lay cao rang/
const OPTICAL = /mat kinh|gong kinh|do thi luc|kinh can|kinh thuoc/
const TRANSFER = /chuyen vien|chuyen tuyen/
const ROOT_CANAL = /lay tuy|dieu tri tuy|chua tuy|nho rang/
const DAYS_OFF = /nghi (?:om |benh |ngoi )?(\d{1,2}) ngay/
const PUBLIC_NAME = /benh vien .*(trung uong|tinh|thanh pho|quan|huyen)|trung tam y te|^bv (trung uong|tinh)/
const PRIVATE_NAME = /quoc te|tu nhan|hong ngoc|vinmec|tam anh|medlatec|hoan my|thu cuc|fv/
/** Printed facility names, used when the dataset has no match. */
const FACILITY_KEYWORD = /benh vien|phong kham|nha khoa|trung tam y te|bvdk|pkdk/
/** A printed name shorter than this is too generic to match a dataset name when it is only a part of it. */
const MIN_PARTIAL_LENGTH = 12
/** Reasons are cut to this many characters. */
const MAX_REASON_LENGTH = 60

interface Candidate {
  /** Original text, whitespace collapsed. */
  text: string
  /** Folded, punctuation removed: used for matching. */
  key: string
}

/** Original line with NFC and collapsed whitespace; the form every index below refers to. */
function clean(line: string): string {
  return line.normalize('NFC').replace(/\s+/g, ' ').trim()
}

/**
 * The value after a folded label on the first line that has it (the rest of that line, or the next line when the
 * label stands alone). Null when no line has the label or the value is empty.
 * @param label folded label, e.g. "chan doan"
 */
function valueAfter(lines: readonly string[], label: string): string | null {
  for (let i = 0; i < lines.length; i++) {
    const text = clean(lines[i])
    // foldVi keeps one character per letter of NFC text, so the folded index points into the cleaned line.
    const at = foldVi(text).indexOf(label)
    if (at < 0) continue
    const rest = text.slice(at + label.length).replace(/^[\s:：.\-–]+/, '').trim()
    if (rest) return rest
    const next = i + 1 < lines.length ? clean(lines[i + 1]) : ''
    return next || null
  }
  return null
}

/** The first value of a label across the pages, in page order. */
function firstValue(docs: readonly ExtractInput[], label: string): string | null {
  for (const doc of docs) {
    const value = valueAfter(doc.lines, label)
    if (value !== null) return value
  }
  return null
}

/** The first date on a line that is not after today; numeric dates first, then "ngày dd tháng mm năm yyyy". */
function dateIn(text: string, today: string): string | null {
  const numeric = datesIn(text).find((d) => d <= today)
  return numeric ?? extractDate([text], today)
}

/** The first date, on the first line carrying the folded label, that has one. Lines without a date are skipped. */
function dateOnLabelLine(docs: readonly ExtractInput[], label: string, today: string): string | null {
  for (const doc of docs) {
    for (const line of doc.lines) {
      if (!foldVi(line).includes(label)) continue
      const date = dateIn(clean(line), today)
      if (date !== null) return date
    }
  }
  return null
}

/** Earliest usable page date of the pages that pass the filter. Page date = docDate, else read from its lines. */
function earliestDate(
  docs: readonly ExtractInput[],
  keep: (doc: ExtractInput) => boolean,
  today: string,
): string | null {
  let best: string | null = null
  for (const doc of docs) {
    if (!keep(doc)) continue
    const date = doc.docDate ?? extractDate(doc.lines, today)
    if (date !== null && date <= today && (best === null || date < best)) best = date
  }
  return best
}

/** Folded, punctuation removed and spaces collapsed; the form facility names are compared in. */
function normalizeName(text: string): string {
  return foldVi(text).replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * The reason: the diagnosis without its leading ICD code, cut at the first comma or semicolon and at 60 characters.
 * Without a diagnosis, the caller passes the value after "lý do khám" or "lý do vào viện".
 */
function shortReason(text: string): string | null {
  const withoutIcd = text.replace(/^[A-Z]\d{2}(\.\d+)?\s*[-–:]\s*/, '')
  const cut = withoutIcd.split(/[,;]/)[0].trim().slice(0, MAX_REASON_LENGTH).trim()
  return cut || null
}

/**
 * The dataset facility the printed name points to, or null. Candidates are the first two lines of every page and the
 * value after "đơn vị bán hàng:". A dataset name matches when it lies inside a candidate, or a candidate of at least 12
 * characters lies inside it. Several matches: the longest name wins. Blacklisted facilities are never matched.
 */
function matchFacility(candidates: readonly Candidate[], facilities: readonly Facility[]): Facility | null {
  let best: Facility | null = null
  for (const facility of facilities) {
    if (facility.blacklisted) continue
    const key = normalizeName(facility.name)
    if (!key) continue
    const hit = candidates.some(
      (c) => c.key.includes(key) || (key.includes(c.key) && c.key.length >= MIN_PARTIAL_LENGTH),
    )
    if (hit && (best === null || key.length > normalizeName(best.name).length)) best = facility
  }
  return best
}

/**
 * Builds the claim suggestion from every page of one claim.
 *
 * Dates: admission and discharge come from the lines labelled "vào viện" and "ra viện"; the treatment date is the date
 * on the "ngày khám" line, else the admission date, else the earliest non-invoice page date, else the invoice date.
 * Dates after `today` are ignored everywhere.
 *
 * Type: inpatient when there is a discharge page or both dates (maternity when the text says so); dental, optical,
 * else outpatient.
 *
 * @param docs the pages of the claim, in the order the user took them
 * @param facilities the facilities dataset (blacklisted entries are ignored for matching)
 * @param today YYYY-MM-DD; later dates are ignored
 */
export function extractClaim(
  docs: readonly ExtractInput[],
  facilities: readonly Facility[],
  today: string,
): ClaimSuggestion {
  const categories = new Set(docs.map((d) => d.category))
  const text = docs.flatMap((d) => d.lines.map((l) => foldVi(l))).join('\n')

  const admissionDate = dateOnLabelLine(docs, 'vao vien', today)
  const dischargeDate = dateOnLabelLine(docs, 'ra vien', today)
  const treatmentDate =
    dateOnLabelLine(docs, 'ngay kham', today) ??
    admissionDate ??
    earliestDate(docs, (d) => !INVOICE_CATEGORIES.includes(d.category), today) ??
    earliestDate(docs, (d) => INVOICE_CATEGORIES.includes(d.category), today)

  const rank = (doc: ExtractInput): number => {
    const index = DIAGNOSIS_RANK.indexOf(doc.category)
    return index === -1 ? DIAGNOSIS_RANK.length : index
  }
  const diagnosis = [...docs]
    .sort((a, b) => rank(a) - rank(b))
    .map((d) => valueAfter(d.lines, 'chan doan'))
    .find((v) => v !== null) ?? null

  const reasonSource = diagnosis ?? firstValue(docs, 'ly do kham') ?? firstValue(docs, 'ly do vao vien')
  const reason = reasonSource === null ? null : shortReason(reasonSource)

  const candidates: Candidate[] = []
  for (const doc of docs) {
    const printed = [...doc.lines.slice(0, 2), valueAfter(doc.lines, 'don vi ban hang')]
    for (const line of printed) {
      if (!line) continue
      const original = clean(line)
      const key = normalizeName(original)
      if (key) candidates.push({ text: original, key })
    }
  }
  const matched = matchFacility(candidates, facilities)
  const printedName = candidates.find((c) => FACILITY_KEYWORD.test(c.key))?.text ?? null
  const facilityName = matched ? matched.name : printedName

  const inpatient = categories.has('discharge') || (admissionDate !== null && dischargeDate !== null)
  const isMaternity = MATERNITY.test(text)
  let type: ClaimType
  if (inpatient) type = isMaternity ? 'maternity' : 'inpatient'
  else if (categories.has('dental-record') || categories.has('treatment-plan') || DENTAL.test(text)) type = 'dental'
  else if (OPTICAL.test(text)) type = 'optical'
  else type = 'outpatient'

  const publicFacility =
    facilityName !== null && PUBLIC_NAME.test(foldVi(facilityName)) && !PRIVATE_NAME.test(foldVi(facilityName))

  const flags: ClaimFlags = {}
  if (categories.has('surgery-cert') || text.includes('phau thuat')) flags.surgery = true
  if (categories.has('transfer') || TRANSFER.test(text)) flags.transfer = true
  if (type === 'inpatient' || type === 'maternity') flags.multiDayTreatment = true
  if (ROOT_CANAL.test(text)) flags.rootCanalOrExtraction = true
  if (publicFacility) flags.publicFacility = true

  const daysMatch = DAYS_OFF.exec(text)

  return {
    type,
    treatmentDate,
    admissionDate,
    dischargeDate,
    facilityId: matched ? matched.id : null,
    facilityName,
    diagnosis,
    reason,
    daysOff: daysMatch ? Number(daysMatch[1]) : null,
    flags,
  }
}
