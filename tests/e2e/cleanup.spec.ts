import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { onboard, settle, warmServiceWorker } from './helpers'

// Viewports set explicitly inside each layout test (narrow 360 px, wide 1280 px), whatever the project default is.
const NARROW = { width: 360, height: 800 }
const WIDE = { width: 1280, height: 800 }

const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const NOTICE_TITLE = 'Chứng từ cũ không thuộc hồ sơ nào'
const NOTICE_BODY =
  /Có 5 chứng từ cũ không thuộc hồ sơ nào \(12,3 MB\)\. Ứng dụng sẽ tự xóa chúng; đã xóa thì không khôi phục được\./
const REMOVED_TEXT = 'Đã tự xóa 5 chứng từ cũ không thuộc hồ sơ nào.'
const CONSENT_KEY = 'cleanup.consent'
const BACKUP_OPENER = { name: 'Sao lưu trước', exact: true } as const
const DELETE_OPENER = { name: 'Xóa ngay', exact: true } as const

interface StoredPerson {
  id: string
  role: string
}
interface StoredDocument {
  id: string
  claimId: string | null
  fileIds: string[]
  updatedAt: number
  deleted: 0 | 1
}
interface StoredFile {
  id: string
  deleted: 0 | 1
  bytes: number
  /** Size of the stored blob in bytes: 0 for a tombstone. */
  size: number
}
interface StoredOp {
  type: string
  entityId: string
}
interface StoredSetting {
  key: string
  value: unknown
}
interface StoredClaim {
  id: string
  wizardStep: number
  deleted: 0 | 1
}

/**
 * Rows of an IndexedDB store of the app, read in the page. Defined here (the same as in claim-archive.spec.ts), not
 * imported, because helpers.ts has no such export.
 */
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

/** The files store read in the page: a Blob cannot cross back to Node, so its size is read there. */
async function storedFiles(page: Page): Promise<StoredFile[]> {
  return page.evaluate(
    () =>
      new Promise<StoredFile[]>((resolve, reject) => {
        const open = indexedDB.open('pti')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const request = db.transaction('files', 'readonly').objectStore('files').getAll()
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            const rows = request.result as { id: string; deleted: 0 | 1; bytes: number; blob: Blob }[]
            resolve(rows.map((f) => ({ id: f.id, deleted: f.deleted, bytes: f.bytes, size: f.blob.size })))
          }
        }
      }),
  )
}

/** Writes the rows of the fixture in one IndexedDB transaction; each file gets a blob of its byte count. */
async function seedRows(
  page: Page,
  rows: { claims: object[]; documents: object[]; files: { id: string; ownerId: string; bytes: number }[]; at: number },
) {
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('pti')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => resolve(open.result)
    })
    const tx = db.transaction(['claims', 'documents', 'files'], 'readwrite')
    for (const claim of rows.claims) tx.objectStore('claims').put(claim)
    for (const doc of rows.documents) tx.objectStore('documents').put(doc)
    for (const file of rows.files) {
      tx.objectStore('files').put({
        id: file.id,
        ownerType: 'document',
        ownerId: file.ownerId,
        kind: 'document',
        mime: 'image/jpeg',
        blob: new Blob([new Uint8Array(file.bytes)], { type: 'image/jpeg' }),
        bytes: file.bytes,
        sha256: file.id,
        createdAt: rows.at,
        updatedAt: rows.at,
        deleted: 0,
      })
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  }, rows)
}

interface SeedClaim {
  id: string
  status: string
  deleted: 0 | 1
  archivedAt: number | null
  /** 0 is the capture step: a draft that has only its first pages. */
  wizardStep: 0 | 5
}

function claimRow(c: SeedClaim, personId: string, at: number) {
  return {
    id: c.id,
    personId,
    type: 'outpatient',
    status: c.status,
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
    totalClaimed: 0,
    approvedAmount: null,
    rejectionReason: null,
    supplementText: null,
    submittedAt: null,
    bundleFileIds: [],
    wizardStep: c.wizardStep,
    sentVia: null,
    gmailThreadId: null,
    lastSubmittedFileIds: [],
    updatedAt: at,
    archivedAt: c.archivedAt,
    archivedDocuments: [],
    deleted: c.deleted,
  }
}

function documentRow(id: string, personId: string, claimId: string | null, fileId: string, updatedAt: number) {
  return {
    id,
    personId,
    claimId,
    category: 'other',
    fileIds: [fileId],
    docDate: null,
    amount: null,
    amountSource: null,
    amountConfirmed: false,
    ocrStatus: 'none',
    ocrText: null,
    ocrCandidates: [],
    lowResolution: false,
    createdAt: updatedAt,
    updatedAt,
    deleted: 0,
  }
}

/**
 * Fixture of this spec, all fake data. Unused (older than 24 h, no live claim): five documents of 12.3 MB in total,
 * doc-unused, doc-unused-b, doc-unused-c and doc-unused-d (no claim) and doc-deleted-claim (claim on the device
 * deleted). Kept: doc-recent (no claim, changed just now) and one old document of each live claim (draft, ready,
 * need_info, submitted, paid and archived). The draft is at the capture step (wizardStep 0).
 */
function fixture(personId: string, now: number) {
  const old = now - 2 * DAY
  const claims: SeedClaim[] = [
    { id: 'claim-deleted', status: 'draft', deleted: 1, archivedAt: null, wizardStep: 5 },
    { id: 'claim-draft', status: 'draft', deleted: 0, archivedAt: null, wizardStep: 0 },
    { id: 'claim-ready', status: 'ready', deleted: 0, archivedAt: null, wizardStep: 5 },
    { id: 'claim-need-info', status: 'need_info', deleted: 0, archivedAt: null, wizardStep: 5 },
    { id: 'claim-submitted', status: 'submitted', deleted: 0, archivedAt: null, wizardStep: 5 },
    { id: 'claim-paid', status: 'paid', deleted: 0, archivedAt: old, wizardStep: 5 },
  ]
  const docs: { id: string; claimId: string | null; bytes: number; updatedAt: number }[] = [
    { id: 'doc-unused', claimId: null, bytes: 3 * MB, updatedAt: old },
    { id: 'doc-unused-b', claimId: null, bytes: 3 * MB, updatedAt: old },
    { id: 'doc-unused-c', claimId: null, bytes: 2 * MB, updatedAt: old },
    { id: 'doc-unused-d', claimId: null, bytes: Math.round(2.3 * MB), updatedAt: old },
    { id: 'doc-deleted-claim', claimId: 'claim-deleted', bytes: 2 * MB, updatedAt: old },
    { id: 'doc-recent', claimId: null, bytes: 1 * MB, updatedAt: now },
    { id: 'doc-draft', claimId: 'claim-draft', bytes: 1 * MB, updatedAt: old },
    { id: 'doc-ready', claimId: 'claim-ready', bytes: 1 * MB, updatedAt: old },
    { id: 'doc-need-info', claimId: 'claim-need-info', bytes: 1 * MB, updatedAt: old },
    { id: 'doc-submitted', claimId: 'claim-submitted', bytes: 1 * MB, updatedAt: old },
    { id: 'doc-paid', claimId: 'claim-paid', bytes: 1 * MB, updatedAt: old },
  ]
  return {
    at: now,
    claims: claims.map((c) => claimRow(c, personId, old)),
    documents: docs.map((d) => documentRow(d.id, personId, d.claimId, `file-${d.id}`, d.updatedAt)),
    files: docs.map((d) => ({ id: `file-${d.id}`, ownerId: d.id, bytes: d.bytes })),
  }
}

/** The two documents the cleanup deletes after "Xóa ngay". Every other fixture document must survive. */
const UNUSED = ['doc-unused', 'doc-unused-b', 'doc-unused-c', 'doc-unused-d', 'doc-deleted-claim']
const KEPT = ['doc-recent', 'doc-draft', 'doc-ready', 'doc-need-info', 'doc-submitted', 'doc-paid']

/** Seeds the fixture into the app's IndexedDB, then reloads so Trang chủ reads it. */
async function seedAndReload(page: Page) {
  const persons = await storedRows<StoredPerson>(page, 'persons')
  const holder = persons.find((p) => p.role === 'holder')
  if (!holder) throw new Error('no holder row after onboarding')
  await seedRows(page, fixture(holder.id, Date.now()))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Nguyễn Văn A', exact: true })).toBeVisible()
}

/** The first-time box of Trang chủ. */
function noticeBox(page: Page): Locator {
  return page.getByRole('region', { name: NOTICE_TITLE, exact: true })
}

/** Box of a locator, failing the test if it is not rendered. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no box')
  return box
}

/** A control is visible and entirely inside the viewport. */
async function expectInViewport(locator: Locator, width: number, height: number) {
  await expect(locator).toBeVisible()
  const box = await boxOf(locator)
  expect(box.x, 'left edge').toBeGreaterThanOrEqual(0)
  expect(box.y, 'top edge').toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(width)
  expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(height)
}

async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test.describe('document-library.cleanup: unused documents on Trang chủ', () => {
  test.setTimeout(120_000)

  test.beforeEach(async ({ page }) => {
    await warmServiceWorker(page)
    await onboard(page)
  })

  test('document-library.cleanup.no-claim: after "Xóa ngay" an old document without a claim is deleted, its file becomes a tombstone and both deletes are queued', async ({
    page,
  }) => {
    await seedAndReload(page)
    await expect(noticeBox(page)).toBeVisible()
    await page.getByRole('button', DELETE_OPENER).click()
    await expect(page.getByRole('status').getByText(REMOVED_TEXT, { exact: true })).toBeVisible()

    const documents = await storedRows<StoredDocument>(page, 'documents')
    const doc = documents.find((d) => d.id === 'doc-unused')
    expect(doc?.deleted, 'doc-unused is deleted').toBe(1)

    const file = (await storedFiles(page)).find((f) => f.id === 'file-doc-unused')
    expect(file?.deleted, 'its file is a tombstone').toBe(1)
    expect(file?.bytes, 'its bytes are gone').toBe(0)
    expect(file?.size, 'its blob is empty').toBe(0)

    const ops = await storedRows<StoredOp>(page, 'outbox')
    expect(ops.some((op) => op.type === 'document.delete' && op.entityId === 'doc-unused')).toBe(true)
    expect(ops.some((op) => op.type === 'file.delete' && op.entityId === 'file-doc-unused')).toBe(true)
  })

  test('document-library.cleanup.live-claims: after "Xóa ngay" only the unused documents are deleted; documents of live claims, recent ones and their files survive', async ({
    page,
  }) => {
    await seedAndReload(page)
    await page.getByRole('button', DELETE_OPENER).click()
    await expect(page.getByRole('status').getByText(REMOVED_TEXT, { exact: true })).toBeVisible()

    const documents = await storedRows<StoredDocument>(page, 'documents')
    const deleted = documents.filter((d) => d.deleted === 1).map((d) => d.id).sort()
    expect(deleted).toEqual([...UNUSED].sort())

    const kept = documents.filter((d) => KEPT.includes(d.id))
    expect(kept).toHaveLength(KEPT.length)
    expect(kept.every((d) => d.deleted === 0)).toBe(true)

    const files = await storedFiles(page)
    for (const id of KEPT) {
      const file = files.find((f) => f.id === `file-${id}`)
      expect(file?.deleted, `file of ${id} is live`).toBe(0)
      expect(file?.bytes, `file of ${id} keeps its bytes`).toBeGreaterThan(0)
      expect(file?.size, `blob of ${id} is intact`).toBeGreaterThan(0)
    }

    const ops = await storedRows<StoredOp>(page, 'outbox')
    const touched = ops.filter((op) => op.type === 'document.delete').map((op) => op.entityId).sort()
    expect(touched).toEqual([...UNUSED].sort())

    // The live draft is still at the capture step: the cleanup does not touch claims.
    const claims = await storedRows<StoredClaim>(page, 'claims')
    expect(claims.find((c) => c.id === 'claim-draft')).toMatchObject({ deleted: 0, wizardStep: 0 })
  })

  test('document-library.cleanup.notice-first: before consent a reload deletes nothing and the box says how many documents and how large', async ({
    page,
  }) => {
    await seedAndReload(page)
    await expect(noticeBox(page)).toBeVisible()
    await expect(noticeBox(page).getByRole('heading', { name: NOTICE_TITLE, exact: true })).toBeVisible()
    await expect(noticeBox(page).getByText(NOTICE_BODY)).toBeVisible()

    // Let the idle cleanup of the start run before reading the rows.
    await settle(page)
    const documents = await storedRows<StoredDocument>(page, 'documents')
    expect(documents.filter((d) => d.deleted === 1)).toHaveLength(0)
    const files = await storedFiles(page)
    expect(files.filter((f) => f.deleted === 1)).toHaveLength(0)
    expect(files.find((f) => f.id === 'file-doc-unused')?.bytes).toBe(3 * MB)
    expect(await storedRows<StoredOp>(page, 'outbox')).toHaveLength(0)

    const settings = await storedRows<StoredSetting>(page, 'settings')
    expect(settings.find((s) => s.key === CONSENT_KEY)).toBeUndefined()
  })

  test('document-library.cleanup.notice-consent: "Xóa ngay" stores consent on this device, deletes the two unused documents and replaces the box by the status line', async ({
    page,
  }) => {
    await seedAndReload(page)
    await expect(noticeBox(page)).toBeVisible()
    await page.getByRole('button', DELETE_OPENER).click()

    const status = page.getByRole('status').getByText(REMOVED_TEXT, { exact: true })
    await expect(status).toBeVisible()
    await expect(noticeBox(page)).toHaveCount(0)

    const settings = await storedRows<StoredSetting>(page, 'settings')
    expect(settings.find((s) => s.key === CONSENT_KEY)?.value).toBe(true)

    const documents = await storedRows<StoredDocument>(page, 'documents')
    expect(documents.filter((d) => d.deleted === 1).map((d) => d.id).sort()).toEqual([...UNUSED].sort())

    // The consent is device-only: the account backup exported after the cleanup has the settings table without it.
    await page.getByRole('link', { name: 'Tài khoản', exact: true }).click()
    await expect(page).toHaveURL(/#\/account$/)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Sao lưu', exact: true }).click()
    const download = await downloadPromise
    const backup = unzipSync(new Uint8Array(readFileSync(await download.path())))
    expect(backup['tables/settings.json'], 'the backup has a settings table').toBeDefined()
    const backedUp = JSON.parse(strFromU8(backup['tables/settings.json'])) as StoredSetting[]
    expect(backedUp.find((s) => s.key === CONSENT_KEY)).toBeUndefined()
  })

  test('document-library.cleanup.notice-backup: "Sao lưu trước" opens the backup section of Tài khoản and deletes nothing', async ({
    page,
  }) => {
    await seedAndReload(page)
    await expect(noticeBox(page)).toBeVisible()
    await page.getByRole('button', BACKUP_OPENER).click()
    await expect(page).toHaveURL(/#\/account$/)
    // The Sao lưu section is scrolled into view, not only the URL changed.
    await expect(page.getByRole('heading', { name: 'Sao lưu và khôi phục', exact: true })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Sao lưu', exact: true })).toBeInViewport()

    await settle(page)
    const documents = await storedRows<StoredDocument>(page, 'documents')
    expect(documents.filter((d) => d.deleted === 1)).toHaveLength(0)
    const settings = await storedRows<StoredSetting>(page, 'settings')
    expect(settings.find((s) => s.key === CONSENT_KEY)).toBeUndefined()
  })

  test('document-library.cleanup.layout.narrow: at 360 px the first-time box, its text and both buttons are visible without horizontal scrolling', async ({
    page,
  }) => {
    await page.setViewportSize(NARROW)
    await seedAndReload(page)
    const box = noticeBox(page)
    await expect(box).toBeVisible()
    await expect(box.getByText(NOTICE_BODY)).toBeVisible()
    await expectInViewport(box, NARROW.width, NARROW.height)
    await expectInViewport(box.getByRole('button', BACKUP_OPENER), NARROW.width, NARROW.height)
    await expectInViewport(box.getByRole('button', DELETE_OPENER), NARROW.width, NARROW.height)
    await expectNoHorizontalScroll(page)
  })

  test('document-library.cleanup.layout.wide: at 1280 px the box sits in the Trang chủ column above the shortcuts, with their width', async ({
    page,
  }) => {
    await page.setViewportSize(WIDE)
    await seedAndReload(page)
    const box = noticeBox(page)
    await expect(box).toBeVisible()
    const shortcut = page.getByRole('link', { name: 'Tạo hồ sơ', exact: true })
    await expect(shortcut).toBeVisible()

    const noticeRect = await boxOf(box)
    const shortcutRect = await boxOf(shortcut)
    expect(noticeRect.y + noticeRect.height, 'box ends above the shortcuts').toBeLessThanOrEqual(shortcutRect.y)
    expect(Math.abs(noticeRect.x - shortcutRect.x), 'same left edge as the shortcuts').toBeLessThan(1)
    expect(Math.abs(noticeRect.width - shortcutRect.width), 'same width as the shortcuts').toBeLessThan(1)
    await expectInViewport(box, WIDE.width, WIDE.height)
    await expectNoHorizontalScroll(page)
  })
})
