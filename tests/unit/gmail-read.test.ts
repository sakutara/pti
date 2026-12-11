import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPtiMessage, listPtiMessageIds } from '../../src/lib/gmail-read'
import { TokenExpiredError } from '../../src/lib/gmail'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const message = (from: string, extra: { name: string; value: string }[] = []) => ({
  id: 'm1',
  threadId: 't1',
  internalDate: '1000',
  payload: {
    mimeType: 'multipart/mixed',
    headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Chủ đề' }, ...extra],
    parts: [
      { mimeType: 'text/html', filename: 'a.html', body: { data: b64('<p>tệp đính kèm</p>') } },
      { mimeType: 'text/html', body: { data: b64('<p>Xin chào</p>') } },
    ],
  },
})

afterEach(() => vi.unstubAllGlobals())

describe('pti-email-updates.read', () => {
  it('pti-email-updates.read.query: every list request is limited to the PTI sender', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(json({ messages: [{ id: 'a' }], nextPageToken: 'next' }))
      .mockResolvedValueOnce(json({ messages: [{ id: 'b' }] }))
    vi.stubGlobal('fetch', fetchFn)
    expect(await listPtiMessageIds('tok', 5_000)).toEqual(['a', 'b'])
    for (const [url] of fetchFn.mock.calls) {
      expect(new URL(url as string).searchParams.get('q')).toBe('from:pticare@pti.com.vn after:5')
    }
  })

  it('reads the inline body as text and skips attachments', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(message('PTI Care <pticare@pti.com.vn>'))))
    const got = await getPtiMessage('tok', 'm1')
    expect(got).toMatchObject({ id: 'm1', threadId: 't1', receivedAt: 1000, subject: 'Chủ đề' })
    expect(got?.text.trim()).toBe('Xin chào')
  })

  it.each([
    'pticare@pti.com.vn.example.org',
    'PTI <someone@example.org>',
    '"<pticare@pti.com.vn>" <someone@example.org>',
  ])('pti-email-updates.read.spoofed-sender: discards %s', async (from) => {
    vi.stubGlobal('fetch', vi.fn(async () => json(message(from))))
    expect(await getPtiMessage('tok', 'm1')).toBeNull()
  })

  it('discards a message Gmail marked dmarc=fail', async () => {
    const failed = message('pticare@pti.com.vn', [{ name: 'Authentication-Results', value: 'mx.google.com; dmarc=fail' }])
    vi.stubGlobal('fetch', vi.fn(async () => json(failed)))
    expect(await getPtiMessage('tok', 'm1')).toBeNull()
  })

  it.each([401, 403])('answers %i as an expired token', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, status)))
    await expect(listPtiMessageIds('tok', 0)).rejects.toBeInstanceOf(TokenExpiredError)
  })
})
