// Classifies a recognised page by its title and keywords. Pure: no DB, no DOM.
// Phrases are matched on folded text (no accents, lower case) so OCR accent errors do not matter.
import { foldVi } from '../lib/text'
import { DOC_CATEGORIES, type DocCategory } from './document-types'

/** A folded phrase and its weight. */
type Phrase = readonly [phrase: string, weight: number]

/** Category result: the winning category and its score (score < 2 means 'other'). */
export interface Classification {
  category: DocCategory
  score: number
}

/** Phrase tables from design.md 1.1. Keys are categories; weights add up for every phrase found on the page. */
const PHRASES: Partial<Record<DocCategory, readonly Phrase[]>> = {
  invoice: [
    ['hoa don gia tri gia tang', 3],
    ['hoa don dien tu', 3],
    ['hoa don ban hang', 3],
    ['hoa don', 1],
    ['ma tra cuu', 2],
    ['ky hieu', 1],
    ['ma so thue', 1],
    ['don vi ban hang', 2],
    ['nguoi mua hang', 2],
    ['tong tien thanh toan', 1],
  ],
  'invoice-breakdown': [
    ['bang ke chi phi', 3],
    ['bang ke chi tiet', 3],
    ['bang ke', 2],
  ],
  prescription: [
    ['don thuoc', 3],
    ['toa thuoc', 3],
    ['ngay uong', 1],
    ['lieu dung', 1],
  ],
  'medical-record': [
    ['so kham benh', 3],
    ['phieu kham benh', 3],
    ['ket qua kham', 2],
    ['benh an', 2],
    ['ly do kham', 1],
  ],
  'lab-order': [
    ['phieu chi dinh', 3],
    ['chi dinh', 1],
  ],
  'lab-result': [
    ['ket qua xet nghiem', 3],
    ['phieu ket qua', 2],
    ['ket qua sieu am', 3],
    ['ket qua chup', 2],
    ['xet nghiem', 1],
  ],
  discharge: [
    ['giay ra vien', 3],
    ['ra vien luc', 2],
    ['vao vien luc', 1],
  ],
  transfer: [
    ['giay chuyen vien', 3],
    ['giay chuyen tuyen', 3],
  ],
  'surgery-cert': [
    ['giay chung nhan phau thuat', 3],
    ['chung nhan phau thuat', 3],
    ['phieu phau thuat', 3],
  ],
  'treatment-plan': [['ke hoach dieu tri', 3]],
  'dental-record': [
    ['phieu dieu tri nha khoa', 3],
    ['dieu tri nha khoa', 2],
    ['so kham rang', 3],
  ],
  xray: [
    ['phim x quang', 3],
    ['x quang', 1],
  ],
}

/** A phrase found in the first this-many lines counts three times. */
const TITLE_LINES = 4
const TITLE_MULTIPLIER = 3
/** Scores below this leave the page as 'other'. */
const MIN_SCORE = 2

/**
 * Scores every category and returns the best one. Each phrase counts once: three times its weight when it is on one
 * of the first 4 lines, once otherwise. Ties go to the category that comes first in DOC_CATEGORIES.
 *
 * @param lines recognised lines of one page, in reading order
 * @returns the category ('other' when the best score is under 2) and that best score
 */
export function classifyDocument(lines: readonly string[]): Classification {
  const folded = lines.map(foldVi)
  const title = folded.slice(0, TITLE_LINES)

  let best: Classification = { category: 'other', score: 0 }
  for (const category of DOC_CATEGORIES) {
    const phrases = PHRASES[category]
    if (!phrases) continue
    let score = 0
    for (const [phrase, weight] of phrases) {
      if (title.some((line) => line.includes(phrase))) score += weight * TITLE_MULTIPLIER
      else if (folded.some((line) => line.includes(phrase))) score += weight
    }
    if (score > best.score) best = { category, score }
  }

  if (best.score < MIN_SCORE) return { category: 'other', score: best.score }
  return best
}
