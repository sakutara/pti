/**
 * Visible text of an HTML email. Uses DOMParser, which never runs scripts or loads images or links. Cells and blocks
 * get a space after them so a label and its value stay separate words.
 */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style, head').forEach((el) => el.remove())
  doc.querySelectorAll('br, p, div, li, tr, td, th, table, h1, h2, h3, h4').forEach((el) => el.append(' '))
  return doc.body.textContent ?? ''
}
