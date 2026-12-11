/**
 * The PTI email check: reads new notices, updates the claims they are clearly about, and keeps a short record of each
 * message so it is handled once. The switch and the check time are settings of this device only.
 */
import { now as stamp, type AppDB } from '../db/db'
import type { Claim } from '../domain/claim-types'
import { parsePtiMail, type PtiNotice } from '../domain/pti-mail'
import { decide, matchNotice } from '../domain/pti-match'
import type { PtiOutcome, PtiUpdate } from '../domain/pti-update'
import { t } from '../i18n'
import { formatDateVi } from '../lib/format-date'
import { getPtiMessage, listPtiMessageIds, type PtiMessage } from '../lib/gmail-read'
import { formatVnd } from '../lib/money'
import { recordPtiNotice, setStatus, type RepoResult } from './claims-repo'
import { forgetReadToken } from './gmail-session'

const ENABLED_KEY = 'ptiMail.enabled'
const LAST_KEY = 'ptiMail.lastCheckedAt'
const DAY = 86_400_000
const FIRST_LOOKBACK = 90 * DAY
/** Looks a little behind the last check, so mail that arrived late is not missed. */
const OVERLAP = 2 * DAY

export interface PtiMailState {
  enabled: boolean
  lastCheckedAt: number | null
}

export async function ptiMailState(db: AppDB): Promise<PtiMailState> {
  const [enabled, last] = await Promise.all([db.settings.get(ENABLED_KEY), db.settings.get(LAST_KEY)])
  return { enabled: enabled?.value === true, lastCheckedAt: typeof last?.value === 'number' ? last.value : null }
}

export async function enablePtiMail(db: AppDB): Promise<void> {
  await db.settings.put({ key: ENABLED_KEY, value: true, updatedAt: stamp() })
}

/** Deletes everything taken from email. Claim statuses and timelines stay. */
export async function disablePtiMail(db: AppDB): Promise<void> {
  forgetReadToken()
  await db.transaction('rw', db.settings, db.ptiUpdates, async () => {
    await db.settings.bulkDelete([ENABLED_KEY, LAST_KEY])
    await db.ptiUpdates.clear()
  })
  await refreshBadge(db)
}

/** Shows the number of unread updates on the app icon, where the browser supports it. */
export async function refreshBadge(db: AppDB): Promise<void> {
  const unread = await db.ptiUpdates.filter((u) => u.seen === 0).count()
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  await (unread > 0 ? nav.setAppBadge?.(unread) : nav.clearAppBadge?.())?.catch(() => undefined)
}

/** Applies a notice to one claim. Returns what happened to the notice. */
async function applyTo(db: AppDB, notice: PtiNotice, claim: Claim): Promise<PtiOutcome> {
  const action = decide(notice, claim)
  const claimNo = notice.claimNo!
  if (action === 'review') return 'review'
  if (action === 'link' || action === 'received') {
    const note =
      action === 'received'
        ? t('pti.event.received', { date: formatDateVi(notice.noticeDate ?? ''), claimNo })
        : null
    const saved = await recordPtiNotice(db, claim.id, claimNo, note)
    if (!saved.ok) return 'review'
    return action === 'received' ? 'applied' : 'linked'
  }

  // An outcome cannot follow need_info directly: PTI has evidently received the supplement.
  if (claim.status === 'need_info') {
    const sent = await setStatus(db, claim.id, 'submitted', {}, { note: t('pti.event.supplementSeen') })
    if (!sent.ok) return 'review'
  }
  const paid = notice.paid!
  const note = t('pti.event.settlement', { amount: formatVnd(paid), claimNo })
  const result = await setStatus(
    db,
    claim.id,
    action === 'approve' ? 'approved' : 'partially_approved',
    { ptiClaimNo: claimNo, approvedAmount: paid, ...(action === 'partial' ? { rejectionReason: t('pti.partialReason') } : {}) },
    { note, amount: paid },
  )
  return result.ok ? 'applied' : 'review'
}

async function handle(db: AppDB, mail: PtiMessage): Promise<void> {
  const notice = parsePtiMail(mail.subject, mail.text)
  let claimId: string | null = null
  let outcome: PtiOutcome = 'unknown'
  if (notice.kind !== 'unknown') {
    const [claims, persons] = await Promise.all([db.claims.toArray(), db.persons.filter((p) => p.deleted === 0).toArray()])
    const found = matchNotice(notice, claims, persons)
    outcome = found.length === 1 ? await applyTo(db, notice, found[0]) : 'review'
    if (found.length === 1) claimId = found[0].id
  }
  await db.ptiUpdates.put({
    id: mail.id,
    threadId: mail.threadId,
    kind: notice.kind,
    claimNo: notice.claimNo,
    insuredName: notice.insuredName,
    noticeDate: notice.noticeDate,
    claimed: notice.claimed,
    paid: notice.paid,
    receivedAt: mail.receivedAt,
    claimId,
    outcome,
    seen: outcome === 'linked' ? 1 : 0,
    updatedAt: stamp(),
  })
}

let running: Promise<void> | null = null

async function check(db: AppDB, token: string, at: Date): Promise<void> {
  const state = await ptiMailState(db)
  if (!state.enabled) return
  const since = state.lastCheckedAt === null ? at.getTime() - FIRST_LOOKBACK : state.lastCheckedAt - OVERLAP
  const ids = await listPtiMessageIds(token, since)
  const known = await db.ptiUpdates.bulkGet(ids)
  const mails: PtiMessage[] = []
  for (const [index, id] of ids.entries()) {
    if (known[index]) continue
    const mail = await getPtiMessage(token, id)
    if (mail) mails.push(mail)
  }
  // Oldest first, so a receipt gives the claim its number before the settlement arrives.
  mails.sort((a, b) => a.receivedAt - b.receivedAt)
  for (const mail of mails) {
    // The user may switch the feature off while the check is running.
    if (!(await ptiMailState(db)).enabled) return
    await handle(db, mail)
  }
  if (!(await ptiMailState(db)).enabled) return
  await db.settings.put({ key: LAST_KEY, value: at.getTime(), updatedAt: stamp() })
  await refreshBadge(db)
}

/** Runs one check; a call made while one is running joins it. Does nothing when the feature is off. */
export function runCheck(db: AppDB, token: string, at: Date = new Date()): Promise<void> {
  running ??= check(db, token, at).finally(() => {
    running = null
  })
  return running
}

/** The user says which claim a message is about. */
export async function assignUpdate(db: AppDB, updateId: string, claimId: string): Promise<RepoResult> {
  const update = await db.ptiUpdates.get(updateId)
  const claim = await db.claims.get(claimId)
  if (!update || !claim || update.kind === 'unknown') return { ok: false, errors: { claim: 'pti.assignFailed' } }
  const notice: PtiNotice = { ...update, employeeCode: null, incidentDate: null }
  const outcome = await applyTo(db, notice, claim)
  if (outcome === 'review') return { ok: false, errors: { claim: 'pti.assignFailed' } }
  await db.ptiUpdates.update(updateId, { claimId, outcome, seen: 1, updatedAt: stamp() })
  await refreshBadge(db)
  return { ok: true }
}

/** Hides a message for good; the row stays so the next check does not bring it back. */
export async function dismissUpdate(db: AppDB, updateId: string): Promise<void> {
  await db.ptiUpdates.update(updateId, { outcome: 'dismissed', seen: 1, updatedAt: stamp() })
  await refreshBadge(db)
}

export async function markClaimSeen(db: AppDB, claimId: string): Promise<void> {
  const changed = await db.ptiUpdates
    .where('claimId')
    .equals(claimId)
    .and((u: PtiUpdate) => u.seen === 0)
    .modify({ seen: 1 })
  if (changed > 0) await refreshBadge(db)
}
