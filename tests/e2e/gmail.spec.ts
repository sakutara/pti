import { test, expect } from '@playwright/test'
import { completeProfile, fillOutpatientUpToReview, noShot, onboard, warmServiceWorker } from './helpers'

/** Fake Google Identity Services: the consent answers at once with a token, no window and no Google account. */
const FAKE_GIS = `window.google = { accounts: { oauth2: { initTokenClient(cfg) { return { requestAccessToken() {
  cfg.callback({ access_token: 'fake-access-token', expires_in: 3600 })
} } } } } };`

/** Any request to a Google host that no fake answers is aborted and recorded. */
const GOOGLE_HOSTS = /^https:\/\/([\w-]+\.)*(google\.com|googleapis\.com|gstatic\.com)\//

test.describe('claim-submission.gmail: the Gmail confirmation', () => {
  test.setTimeout(240_000)

  test('claim-submission.gmail.offline: the confirm screen lists the sender, recipient and files; Gửi is disabled offline and nothing is sent', async ({
    page,
    context,
  }) => {
    const blocked: string[] = []
    const sends: string[] = []
    // Playwright answers with the last matching route, so the catch-all goes first and the fakes after it.
    await context.route(GOOGLE_HOSTS, (route) => {
      blocked.push(route.request().url())
      return route.abort()
    })
    await context.route(/accounts\.google\.com\/gsi\/client/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GIS }),
    )
    await context.route(/www\.googleapis\.com\/oauth2\/v3\/userinfo/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ email: 'me@gmail.com' }) }),
    )
    await context.route(/gmail\.googleapis\.com\/upload\/gmail\/v1\/users\/me\/messages\/send/, (route) => {
      sends.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'm1', threadId: 't1' }) })
    })

    await warmServiceWorker(page)
    await onboard(page)
    await completeProfile(page)
    await fillOutpatientUpToReview(page, noShot)
    await page.getByRole('button', { name: 'Dựng hai tệp PDF', exact: true }).click()

    // Connect Gmail from the send step: explanation, then consent (faked).
    await page.getByRole('button', { name: 'Kết nối Gmail', exact: true }).click()
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()

    // The confirmation: sender, recipient, copy, subject and both files with sizes.
    await expect(page.getByText('Gửi từ me@gmail.com', { exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('Gửi bằng Gmail', { exact: true })).toBeVisible()
    await expect(page.getByText('nhanhsbt.mn@pti.com.vn', { exact: true })).toBeVisible()
    await expect(page.getByText('vietnamMMBclaims@marsh.com', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Tiêu đề', { exact: true })).not.toHaveValue('')
    await expect(page.getByText(/^GYC .+\.pdf$/)).toBeVisible()
    await expect(page.getByText(/^Chứng từ .+\.pdf$/)).toBeVisible()
    await expect(page.getByText(/ (KB|MB)$/).first()).toBeVisible()
    expect(sends).toEqual([])

    await context.setOffline(true)
    await expect(page.getByText(/^Đang ngoại tuyến nên chưa gửi được/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Gửi', exact: true })).toBeDisabled()
    expect(sends).toEqual([])
    expect(blocked).toEqual([])
  })
})

const SHOTS = process.env.PTI_SHOTS

test.describe('pti-email-updates: checking PTI mail', () => {
  test.setTimeout(120_000)

  test('pti-email-updates.switch.enable: turn it on, see the PTI notice on the home page, turn it off', async ({ page, context }) => {
    const searches: string[] = []
    const blocked: string[] = []
    const claimNo = '0000001/CN.4.5/BT-092/000/2026'
    const html = `<table><tr><td>ID Claim:</td><td>${claimNo}</td></tr><tr><td>X/Insured</td><td>NGUYEN VAN A - 10000001</td></tr>
<tr><td>Claimed Amount:</td><td>500,000 VND</td></tr><tr><td>Paid Amount:</td><td>500,000 VND</td></tr></table>`
    await context.route(GOOGLE_HOSTS, (route) => {
      blocked.push(route.request().url())
      return route.abort()
    })
    await context.route(/accounts\.google\.com\/gsi\/client/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_GIS }),
    )
    await context.route(/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages/, (route) => {
      const url = new URL(route.request().url())
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization' }
      if (url.pathname.endsWith('/messages')) {
        searches.push(url.searchParams.get('q') ?? '')
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ messages: [{ id: 'm1' }] }) })
      }
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'm1',
          threadId: 't1',
          internalDate: String(Date.now()),
          payload: {
            mimeType: 'text/html',
            headers: [
              { name: 'From', value: 'pticare@pti.com.vn' },
              { name: 'Subject', value: 'ABC - NOTICE OF CLAIM SETTLEMENT - NGUYEN VAN A' },
            ],
            body: { data: Buffer.from(html).toString('base64url') },
          },
        }),
      })
    })

    await warmServiceWorker(page)
    await onboard(page)
    await page.goto('./#/account')
    await page.getByRole('button', { name: 'Bật cập nhật từ email', exact: true }).click()
    await expect(page.getByText(/chỉ tìm và đọc thư từ pticare@pti\.com\.vn/)).toBeVisible()
    expect(searches).toEqual([])
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/explain.png`, fullPage: true })
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
    await expect(page.getByText('Đang bật', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Kiểm tra lần cuối/)).toBeVisible()
    expect(searches[0]).toMatch(/^from:pticare@pti\.com\.vn after:\d+$/)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/enabled.png`, fullPage: true })

    await page.goto('./#/')
    await expect(page.getByText(`PTI báo chi trả 500.000 đ cho hồ sơ ${claimNo} của NGUYEN VAN A. Cần bạn xem.`)).toBeVisible()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-desktop.png`, fullPage: true })
    await page.setViewportSize({ width: 360, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-mobile.png`, fullPage: true })

    await page.goto('./#/account')
    await page.getByRole('button', { name: 'Tắt cập nhật từ email', exact: true }).click()
    await expect(page.getByText('Đang tắt', { exact: true })).toBeVisible()
    await page.goto('./#/')
    await expect(page.getByText(/PTI báo chi trả/)).toHaveCount(0)
    expect(blocked).toEqual([])
  })
})
