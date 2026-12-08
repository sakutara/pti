import type { AppDB } from '../db/db'
import { isOverdue } from '../domain/working-days'
import type { ReplyWindow } from '../domain/requirements-schema'
import { STATUS_GROUPS } from './claims-repo'

/** Claims in progress: the inProgress group, submitted through approved (app-shell.home.summary). */
export async function countOpenClaims(db: AppDB): Promise<number> {
  const inProgress: readonly string[] = STATUS_GROUPS.inProgress
  const rows = await db.claims.filter((c) => c.deleted === 0 && inProgress.includes(c.status)).toArray()
  return rows.length
}

/** Submitted claims whose reply time has passed on `today` (YYYY-MM-DD), by the reply windows of the administrator. */
export async function countOverdue(db: AppDB, today: string, windows: readonly ReplyWindow[]): Promise<number> {
  const rows = await db.claims.filter((c) => c.deleted === 0 && c.status === 'submitted').toArray()
  return rows.filter((c) => isOverdue(c, today, windows)).length
}
