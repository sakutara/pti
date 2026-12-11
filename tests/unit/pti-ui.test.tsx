import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cfg = vi.hoisted(() => ({ id: 'test-client-id.apps.example' }))
vi.mock('../../src/config', () => ({
  get GOOGLE_CLIENT_ID() {
    return cfg.id
  },
  gmailEnabled: () => cfg.id !== '',
}))

import { db } from '../../src/db/db'
import { enablePtiMail, ptiMailState } from '../../src/data/pti-check'
import { forgetReadToken } from '../../src/data/gmail-session'
import { PtiMailSettings } from '../../src/ui/PtiMailSettings'
import { PtiUpdatesCard } from '../../src/ui/PtiUpdatesCard'
import type { Claim } from '../../src/domain/claim-types'
import type { Person } from '../../src/domain/types'

let scopes: string[] = []
let grant = true
let windows = 0

function installGoogle() {
  ;(window as unknown as { google: unknown }).google = {
    accounts: {
      oauth2: {
        initTokenClient: (c: { scope: string; callback: (r: object) => void }) => ({
          requestAccessToken: () => {
            windows++
            scopes.push(c.scope)
            queueMicrotask(() => c.callback(grant ? { access_token: 'tok', expires_in: 3600 } : { error: 'access_denied' }))
          },
        }),
      },
    },
  }
}

const update = (over: object) => ({
  id: 'm1', threadId: 't1', kind: 'settlement' as const, claimNo: 'N1', insuredName: 'NGUYEN VAN A', noticeDate: null,
  claimed: 500_000, paid: 500_000, receivedAt: 1, claimId: 'c1', outcome: 'applied' as const, seen: 0 as const, updatedAt: 1, ...over,
})

beforeEach(async () => {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
  scopes = []
  grant = true
  windows = 0
  forgetReadToken()
  installGoogle()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ messages: [] }))))
})
afterEach(() => vi.unstubAllGlobals())

const button = (name: string) => screen.findByRole('button', { name })
async function tap(name: string) {
  const el = await button(name)
  await waitFor(() => expect(el).not.toBeDisabled())
  fireEvent.click(el)
}

describe('pti-email-updates.switch', () => {
  it('pti-email-updates.switch.default-off: shows off', async () => {
    render(<PtiMailSettings />)
    expect(await screen.findByText('Đang tắt')).toBeInTheDocument()
    expect(windows).toBe(0)
  })

  it('pti-email-updates.switch.enable: explains first, then asks for read permission only', async () => {
    render(<PtiMailSettings />)
    await tap('Bật cập nhật từ email')
    expect(screen.getByText(/chỉ tìm và đọc thư từ pticare@pti.com.vn/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' })).toHaveAttribute('href', '/privacy/')
    expect(windows).toBe(0)
    await tap('Tiếp tục')
    expect(await screen.findByText('Đang bật')).toBeInTheDocument()
    expect(scopes).toEqual(['openid email https://www.googleapis.com/auth/gmail.readonly'])
    await waitFor(async () => expect((await ptiMailState(db)).lastCheckedAt).not.toBeNull())
  })

  it('pti-email-updates.switch.denied: stays off', async () => {
    grant = false
    render(<PtiMailSettings />)
    await tap('Bật cập nhật từ email')
    await tap('Tiếp tục')
    expect(await screen.findByRole('alert')).toHaveTextContent('chưa cấp quyền')
    expect((await ptiMailState(db)).enabled).toBe(false)
  })
})

describe('pti-email-updates home card', () => {
  it('is absent while the feature is off', async () => {
    await db.ptiUpdates.put(update({}))
    const { container } = render(<PtiUpdatesCard />)
    await new Promise((r) => setTimeout(r, 50))
    expect(container).toBeEmptyDOMElement()
  })

  it('pti-email-updates.schedule.needs-tap: offers the check and opens no window by itself', async () => {
    await enablePtiMail(db)
    render(<PtiUpdatesCard />)
    await button('Kiểm tra email PTI')
    expect(windows).toBe(0)
  })

  it('pti-email-updates.notify.new: names the claim and its status and links to it', async () => {
    await enablePtiMail(db)
    await db.persons.put({ id: 'p1', fullName: 'Nguyễn Văn A' } as Person)
    await db.claims.put({ id: 'c1', personId: 'p1', type: 'outpatient', status: 'approved', deleted: 0 } as Claim)
    await db.ptiUpdates.put(update({}))
    render(<PtiUpdatesCard />)
    const link = await screen.findByRole('link', { name: /Nguyễn Văn A · .*: / })
    expect(link).toHaveAttribute('href', '#/claims/c1')
  })

  it('pti-email-updates.apply.unknown: links to the mail and can be dismissed', async () => {
    await enablePtiMail(db)
    await db.ptiUpdates.put(update({ kind: 'unknown', outcome: 'unknown', claimId: null }))
    render(<PtiUpdatesCard />)
    expect(await screen.findByText(/chưa đọc được/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở thư PTI trong Gmail' }).getAttribute('href')).toContain('t1')
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ qua' }))
    await waitFor(() => expect(screen.queryByText(/chưa đọc được/)).not.toBeInTheDocument())
  })
})
