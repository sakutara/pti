/**
 * Runs the PTI email check by itself when it is due and a read token is still valid: at startup, when the app comes
 * back to the screen, and at 18:00 if it is open. It never opens a Google window; without a token the home page
 * offers the check as a tap.
 */
import type { AppDB } from '../db/db'
import { isDue, nextSlot } from '../domain/check-schedule'
import { readToken } from './gmail-session'
import { ptiMailState, refreshBadge, runCheck } from './pti-check'

export async function checkIfDue(db: AppDB, now: Date = new Date()): Promise<void> {
  const state = await ptiMailState(db)
  const token = readToken()
  if (!state.enabled || token === null || !navigator.onLine || !isDue(state.lastCheckedAt, now)) return
  // A failure leaves the check due, so the home page keeps offering it.
  await runCheck(db, token, now).catch(() => undefined)
}

export function startPtiScheduler(db: AppDB): void {
  const run = () => void checkIfDue(db).catch(() => undefined)
  const arm = () => {
    globalThis.setTimeout(() => {
      run()
      arm()
    }, nextSlot(new Date()).getTime() - Date.now())
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') run()
  })
  arm()
  run()
  void refreshBadge(db).catch(() => undefined)
}
