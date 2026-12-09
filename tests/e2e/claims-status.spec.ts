import { test, expect, type Locator, type Page } from '@playwright/test'
import type { Claim, ClaimEvent, ClaimStatus } from '../../src/domain/claim-types'
import { onboard } from './helpers'

// Viewports of the layout scenarios, set explicitly inside the tests (the project viewport does not decide them).
const NARROW = { width: 360, height: 800 }
const WIDE = { width: 1280, height: 800 }

const GROUP_CHIPS = ['Đang hoạt động', 'Đang soạn', 'Đang xử lý', 'Bị từ chối', 'Đã xong'] as const
const HOLDER = 'Nguyễn Văn A'
const SUBMITTED_AT = Date.UTC(2026, 0, 5, 1)
const TOTAL = 750000

// Claims of one status each, seeded through IndexedDB rows of the app's own stores (no helper in helpers.ts).
const SEEDED = {
  draft: 'c-draft',
  ready: 'c-ready',
  submitted: 'c-submitted',
  approved: 'c-approved',
  partial: 'c-partial',
  rejected: 'c-rejected',
  paid: 'c-paid',
  overdue: 'c-overdue',
} as const

interface StoredPerson {
  id: string
  role: string
  fullName: string
}

/** Rows of an IndexedDB store of the app, read in the page. Local copy, as in claim-archive.spec.ts. */
async function storedRows<T>(page: Page, store: string): Promise<T[]> {
  return page.evaluate(
    (store) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const request = db.transaction(store, 'readonly').objectStore(store).getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            resolve(request.result)
          }
        }
      }),
    store,
  ) as Promise<T[]>
}

/** Writes rows straight into one of the app's IndexedDB stores (the rows the repo would write, no outbox entry). */
async function putRows(page: Page, store: string, rows: unknown[]) {
  await page.evaluate(
    ({ store, rows }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(store, 'readwrite')
          for (const row of rows) tx.objectStore(store).put(row)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { store, rows },
  )
}

/** A claim of the holder, outpatient, 750.000 đ. Statuses after a draft or ready carry a submission time. */
function claimRow(id: string, personId: string, status: ClaimStatus, patch: Partial<Claim> = {}): Claim {
  const submitted = status !== 'draft' && status !== 'ready'
  return {
    id,
    personId,
    type: 'outpatient',
    status,
    treatmentDate: '2026-11-20',
    facilityId: null,
    facilityName: 'Bệnh viện Mẫu',
    reason: 'Đau họng',
    originalsSubmittedAt: null,
    daysOff: 0,
    admissionDate: null,
    dischargeDate: null,
    bank: null,
    notApplicable: [],
    diagnosis: null,
    flags: {},
    totalClaimed: TOTAL,
    approvedAmount: null,
    rejectionReason: null,
    supplementText: null,
    submittedAt: submitted ? SUBMITTED_AT : null,
    bundleFileIds: [],
    wizardStep: 5,
    sentVia: submitted ? 'mailto' : null,
    gmailThreadId: null,
    lastSubmittedFileIds: [],
    updatedAt: SUBMITTED_AT,
    archivedAt: null,
    archivedDocuments: [],
    deleted: 0,
    ...patch,
  }
}

/** Onboards the fixed holder, then seeds the claims (and their events) in the app's stores. */
async function openWithClaims(page: Page, claims: Claim[], events: ClaimEvent[] = []) {
  await page.goto('./')
  await onboard(page)
  const persons = await storedRows<StoredPerson>(page, 'persons')
  const holder = persons.find((p) => p.role === 'holder')
  if (!holder) throw new Error('no holder after onboarding')
  await putRows(
    page,
    'claims',
    claims.map((c) => ({ ...c, personId: holder.id })),
  )
  await putRows(page, 'claimEvents', events)
}

/** The five status chips and the claims of the seeded list, once the list is on screen. */
function seedList(personId: string): Claim[] {
  return [
    claimRow(SEEDED.draft, personId, 'draft'),
    claimRow(SEEDED.submitted, personId, 'submitted'),
    claimRow(SEEDED.approved, personId, 'approved'),
    claimRow(SEEDED.partial, personId, 'partially_approved', { approvedAmount: 500000 }),
    claimRow(SEEDED.rejected, personId, 'rejected', { rejectionReason: 'Thiếu hóa đơn gốc' }),
    claimRow(SEEDED.paid, personId, 'paid', { approvedAmount: TOTAL }),
  ]
}

/** Computed `user-select` of an element, read from getComputedStyle (not from class names). */
async function computedUserSelect(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).userSelect)
}

/**
 * Whether the text of an element can be selected: none when the element or one of its ancestors computes to
 * `user-select: none` (the property does not inherit, so the status text is checked through its row).
 */
async function effectiveUserSelect(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (getComputedStyle(node).userSelect === 'none') return 'none'
    }
    return getComputedStyle(el).userSelect
  })
}

/** Box of a rendered element; fails the test when it has none. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no box')
  return box
}

async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

/** The claim detail article (the right pane of the wide layout, the only pane of the narrow detail route). */
function detail(page: Page): Locator {
  return page.locator('article[aria-labelledby="claim-detail-title"]')
}

/** Row of the list for a claim id. */
function row(page: Page, id: string): Locator {
  return page.locator(`a[href="#/claims/${id}"]`)
}

test.describe('claims.list: default active group and the status chips', () => {
  test('claims.list.default-active: "Đang hoạt động" is pressed and only the draft, submitted, approved and partially approved claims are listed', async ({
    page,
  }) => {
    await openWithClaims(page, seedList('x'))
    await page.goto('./#/claims')

    await expect(page.getByRole('button', { name: 'Đang hoạt động', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(row(page, SEEDED.draft)).toHaveCount(1)
    await expect(row(page, SEEDED.submitted)).toHaveCount(1)
    await expect(row(page, SEEDED.approved)).toHaveCount(1)
    await expect(row(page, SEEDED.partial)).toHaveCount(1)
    await expect(row(page, SEEDED.rejected)).toHaveCount(0)
    await expect(row(page, SEEDED.paid)).toHaveCount(0)
  })

  test('claims.list.no-all: the chips are exactly the five status groups', async ({ page }) => {
    await openWithClaims(page, seedList('x'))
    await page.goto('./#/claims')

    const chips = page.getByRole('button', { name: /^(Đang|Bị|Đã)/ })
    await expect(chips).toHaveCount(GROUP_CHIPS.length)
    for (const label of GROUP_CHIPS) {
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(1)
    }
    await expect(page.getByRole('button', { name: 'Tất cả', exact: true })).toHaveCount(0)
  })

  test('claims.list.layout.narrow: the five status chips wrap above the list without horizontal scrolling at 360 px', async ({
    page,
  }) => {
    await page.setViewportSize(NARROW)
    await openWithClaims(page, seedList('x'))
    await page.goto('./#/claims')

    const chips = GROUP_CHIPS.map((label) => page.getByRole('button', { name: label, exact: true }))
    for (const chip of chips) {
      await expect(chip).toBeVisible()
      const box = await boxOf(chip)
      expect(box.x, 'chip left edge').toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, 'chip right edge').toBeLessThanOrEqual(NARROW.width)
    }
    // The chips share one wrapping container: it must not scroll sideways.
    const scrolls = await chips[0].locator('xpath=..').evaluate((el) => el.scrollWidth <= el.clientWidth)
    expect(scrolls).toBe(true)
    await expectNoHorizontalScroll(page)

    // Every chip sits above the first list row.
    const firstRow = await boxOf(page.locator('ul a[href^="#/claims/"]').first())
    for (const chip of chips) {
      const box = await boxOf(chip)
      expect(box.y + box.height, 'chip bottom').toBeLessThanOrEqual(firstRow.y)
    }
  })

  test('claims.list.layout.wide: a claim recorded as paid leaves the "Đang hoạt động" list and its detail stays open at 1280 px', async ({
    page,
  }) => {
    await page.setViewportSize(WIDE)
    await openWithClaims(page, seedList('x'))
    await page.goto(`./#/claims/${SEEDED.approved}`)

    await expect(row(page, SEEDED.approved)).toBeVisible()
    await expect(detail(page).getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()

    await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Đã chi trả' })
    await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()

    await expect(detail(page).locator('header')).toContainText('Đã chi trả')
    await expect(row(page, SEEDED.approved)).toHaveCount(0)
    await expect(detail(page).getByRole('heading', { name: 'Ngoại trú', exact: true })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`#/claims/${SEEDED.approved}$`))
  })
})

test.describe('claims.status-text: status information is not selectable', () => {
  test('claims.status-text.list: the status chips and a claim row compute user-select none', async ({ page }) => {
    await openWithClaims(page, seedList('x'))
    await page.goto('./#/claims')

    for (const label of GROUP_CHIPS) {
      expect(await computedUserSelect(page.getByRole('button', { name: label, exact: true }))).toBe('none')
    }
    const submittedRow = row(page, SEEDED.submitted)
    expect(await computedUserSelect(submittedRow)).toBe('none')
    // The row status "Đã gửi" has no own rule: its text is unselectable through the row (effective value).
    expect(await effectiveUserSelect(submittedRow.getByText('Đã gửi', { exact: true }))).toBe('none')
  })

  test('claims.status-text.detail: the status label, the overdue mark and each timeline date and status compute user-select none', async ({
    page,
  }) => {
    const events: ClaimEvent[] = [
      { id: 'e-1', claimId: SEEDED.overdue, at: SUBMITTED_AT, status: 'submitted', note: '', amount: null, updatedAt: SUBMITTED_AT, deleted: 0 },
      { id: 'e-2', claimId: SEEDED.overdue, at: SUBMITTED_AT + 86_400_000, status: 'need_info', note: 'Cần đơn thuốc', amount: null, updatedAt: SUBMITTED_AT, deleted: 0 },
    ]
    await openWithClaims(page, [claimRow(SEEDED.overdue, 'x', 'submitted')], events)
    await page.goto(`./#/claims/${SEEDED.overdue}`)

    const article = detail(page)
    const statusLabel = article.locator('p').filter({ hasText: /^Đã gửi$/ })
    await expect(statusLabel).toBeVisible()
    expect(await computedUserSelect(statusLabel)).toBe('none')

    const overdue = article.locator('p').filter({ hasText: /Quá thời hạn phản hồi/ })
    await expect(overdue).toBeVisible()
    expect(await computedUserSelect(overdue)).toBe('none')

    const timeline = article.locator('ol[aria-label="Lịch sử"] > li')
    await expect(timeline).toHaveCount(2)
    for (let i = 0; i < 2; i++) {
      const [date, status] = [timeline.nth(i).locator('span').nth(0), timeline.nth(i).locator('span').nth(1)]
      expect(await computedUserSelect(date), `timeline ${i} date`).toBe('none')
      expect(await computedUserSelect(status), `timeline ${i} status`).toBe('none')
    }
  })

  test('claims.status-text.reason-selectable: the reason of a rejected claim and its amounts do not compute user-select none', async ({
    page,
  }) => {
    await openWithClaims(page, [claimRow(SEEDED.rejected, 'x', 'rejected', { rejectionReason: 'Thiếu hóa đơn gốc' })])
    await page.goto(`./#/claims/${SEEDED.rejected}`)

    const article = detail(page)
    const reason = article.getByText('Thiếu hóa đơn gốc', { exact: true })
    await expect(reason).toBeVisible()
    expect(await computedUserSelect(reason)).not.toBe('none')
    expect(await effectiveUserSelect(reason)).not.toBe('none')

    const amount = article.locator('dd').filter({ hasText: '750.000 đ' })
    await expect(amount).toHaveCount(1)
    expect(await computedUserSelect(amount)).not.toBe('none')
  })
})

test.describe('claim-tracking.status: approved amount comes from the total', () => {
  test('claim-tracking.status.approved-auto: "Được duyệt" asks no amount, shows 750.000 đ and stores the total as approved amount and event amount', async ({
    page,
  }) => {
    await openWithClaims(page, [claimRow(SEEDED.submitted, 'x', 'submitted')])
    await page.goto(`./#/claims/${SEEDED.submitted}`)
    await expect(detail(page).locator('header')).toContainText('Đã gửi')

    await page.getByLabel('Kết quả', { exact: true }).selectOption({ label: 'Được duyệt' })
    const form = page.locator('form[aria-labelledby="outcome-title"]')
    await expect(form).toContainText('750.000 đ')
    await expect(page.locator('#outcome-amount')).toHaveCount(0)

    await page.getByRole('button', { name: 'Lưu kết quả', exact: true }).click()
    await expect(detail(page).locator('header')).toContainText('Được duyệt')

    const claim = (await storedRows<Claim>(page, 'claims')).find((c) => c.id === SEEDED.submitted)
    expect(claim?.status).toBe('approved')
    expect(claim?.approvedAmount).toBe(TOTAL)
    const events = (await storedRows<ClaimEvent>(page, 'claimEvents')).filter((e) => e.claimId === SEEDED.submitted)
    expect(events).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'approved', amount: TOTAL, deleted: 0 })]),
    )
  })
})

test.describe('claims.invoice and app-shell.home: no invoice guidance on Trang chủ', () => {
  test('claims.invoice.not-on-home: Trang chủ has no "Xuất hóa đơn" shortcut', async ({ page }) => {
    await page.goto('./')
    await onboard(page)

    await expect(page.getByText('Xuất hóa đơn', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Xuất hóa đơn/ })).toHaveCount(0)
    await expect(page.locator('a[href="#/invoice-guide"]')).toHaveCount(0)
  })

  test('claims.invoice.old-route: #/invoice-guide and #/documents land on Trang chủ and the hash becomes #/', async ({
    page,
  }) => {
    await page.goto('./')
    await onboard(page)

    for (const old of ['#/invoice-guide', '#/documents']) {
      await page.goto(`./${old}`)
      await expect(page).toHaveURL(/#\/$/)
      await expect(page.getByRole('heading', { name: HOLDER, exact: true })).toBeVisible()
    }
  })

  test('app-shell.home.shortcuts: the shortcuts are "Thẻ bảo hiểm", "Tạo hồ sơ" and "Quyền lợi", with no "Chứng từ" or "Xuất hóa đơn"', async ({
    page,
  }) => {
    await page.goto('./')
    await onboard(page)

    await expect(page.getByRole('link', { name: 'Thẻ bảo hiểm', exact: true })).toHaveAttribute('href', '#/wallet')
    await expect(page.getByRole('link', { name: 'Tạo hồ sơ', exact: true })).toHaveAttribute('href', '#/claims/new')
    await expect(page.getByRole('link', { name: 'Quyền lợi', exact: true })).toHaveAttribute('href', '#/benefits')
    await expect(page.getByRole('link', { name: /Chứng từ/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Xuất hóa đơn/ })).toHaveCount(0)
  })
})
