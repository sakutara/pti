/*
 * Reads mail from one sender only. Google has no permission that narrow, so the limit lives here: every search starts
 * with from:PTI_SENDER, only ids that search returned are fetched, and the From header is checked again before the
 * body is used. Attachments are never fetched and links are never opened.
 */
import { GmailError, TokenExpiredError } from './gmail'
import { htmlToText } from './html-text'

export const PTI_SENDER = 'pticare@pti.com.vn'
const MESSAGES_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const MAX_PAGES = 5

interface Header { name: string; value: string }
interface Part {
  mimeType?: string
  filename?: string
  headers?: Header[]
  body?: { data?: string }
  parts?: Part[]
}

export interface PtiMessage {
  id: string
  threadId: string
  /** Epoch ms. */
  receivedAt: number
  subject: string
  text: string
}

async function getJson(token: string, url: string): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  } catch {
    throw new GmailError(0, 'network error while reading')
  }
  // 403: the token does not carry the read permission.
  if (res.status === 401 || res.status === 403) throw new TokenExpiredError()
  if (!res.ok) throw new GmailError(res.status, `Gmail answered ${res.status}`)
  return res.json()
}

/** Ids of PTI messages that arrived after `since` (epoch ms), newest first as Gmail lists them. */
export async function listPtiMessageIds(token: string, since: number): Promise<string[]> {
  const ids: string[] = []
  let pageToken: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ q: `from:${PTI_SENDER} after:${Math.floor(since / 1000)}`, maxResults: '100' })
    if (pageToken) query.set('pageToken', pageToken)
    const data = (await getJson(token, `${MESSAGES_URL}?${query}`)) as {
      messages?: { id: string }[]
      nextPageToken?: string
    }
    ids.push(...(data.messages ?? []).map((m) => m.id))
    pageToken = data.nextPageToken
    if (!pageToken) break
  }
  return ids
}

const header = (headers: readonly Header[], name: string) =>
  headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''

/** The address of a From header: the last <...>, so a display name that contains an address does not count. */
function addressOf(from: string): string {
  const angled = /<([^<>]*)>\s*$/.exec(from)
  return (angled ? angled[1] : from).trim().toLowerCase()
}

function decode(data: string): string {
  const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))
}

/** The first inline part of a type. Parts with a file name are attachments and are skipped. */
function findBody(part: Part, mimeType: string): string | null {
  if (!part.filename && part.mimeType === mimeType && part.body?.data) return decode(part.body.data)
  for (const child of part.parts ?? []) {
    const found = findBody(child, mimeType)
    if (found !== null) return found
  }
  return null
}

/** One message, or null when it is not from PTI or Gmail says the sender check (DMARC) failed. */
export async function getPtiMessage(token: string, id: string): Promise<PtiMessage | null> {
  const data = (await getJson(token, `${MESSAGES_URL}/${encodeURIComponent(id)}?format=full`)) as {
    id: string
    threadId: string
    internalDate: string
    payload: Part
  }
  const headers = data.payload.headers ?? []
  if (addressOf(header(headers, 'From')) !== PTI_SENDER) return null
  // Gmail puts its own result first; later ones can be written by the sender.
  if (/\bdmarc=fail\b/i.test(header(headers, 'Authentication-Results'))) return null

  const html = findBody(data.payload, 'text/html')
  const text = html !== null ? htmlToText(html) : (findBody(data.payload, 'text/plain') ?? '')
  return { id: data.id, threadId: data.threadId, receivedAt: Number(data.internalDate), subject: header(headers, 'Subject'), text }
}
