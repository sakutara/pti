import { signal } from '@preact/signals'
import type { AppDB } from '../db/db'
import { purgeFiles } from './files-repo'
import { enqueue } from '../sync/outbox'
import type { DocumentRecord } from '../domain/document-types'
import type { Claim } from '../domain/claim-types'
import type { Person, StoredFile } from '../domain/types'

/** A document with no claim is unused only when it was last changed strictly more than this long ago. */
export const UNUSED_AFTER_MS = 24 * 60 * 60 * 1000

export interface CleanupPlan {
  /** Ids of the unused documents, sorted. */
  documentIds: string[]
  count: number
  /** Bytes of the live files these documents own (the files the cleanup would delete). */
  bytes: number
}

/**
 * Reports which documents the cleanup would delete and how much they hold. Read-only: nothing is written.
 * A document is unused when it is live and either has no claim and was last changed more than 24 h before `now`,
 * or belongs to a claim on the device that is deleted. A document is kept when one of its files is still referenced
 * by a live claim (bundleFileIds, lastSubmittedFileIds) or a live person (card front/back).
 */
export async function planCleanup(db: AppDB, now: number): Promise<CleanupPlan> {
  return db.transaction('r', db.documents, db.claims, db.persons, db.files, async () => {
    const documents = await db.documents.toArray()
    const claims = await db.claims.toArray()
    const persons = await db.persons.toArray()

    const claimById = new Map<string, Claim>(claims.map((c) => [c.id, c]))
    const liveRefs = liveFileReferences(claims, persons)

    const unused = documents.filter(
      (doc) => isUnusedCandidate(doc, claimById, now) && !doc.fileIds.some((id) => liveRefs.has(id)),
    )
    const fileIds = [...new Set(unused.flatMap((doc) => doc.fileIds))]
    const files = await db.files.bulkGet(fileIds)
    const fileById = new Map<string, StoredFile>()
    for (const file of files) if (file) fileById.set(file.id, file)

    const documentIds = unused.map((doc) => doc.id).sort()
    let bytes = 0
    for (const doc of unused) {
      for (const id of doc.fileIds) {
        const file = fileById.get(id)
        if (file && file.ownerType === 'document' && file.ownerId === doc.id && file.deleted === 0) bytes += file.bytes
      }
    }
    return { documentIds, count: documentIds.length, bytes }
  })
}

function isUnusedCandidate(doc: DocumentRecord, claimById: Map<string, Claim>, now: number): boolean {
  if (doc.deleted !== 0) return false
  if (doc.claimId === null) return doc.updatedAt < now - UNUSED_AFTER_MS
  const claim = claimById.get(doc.claimId)
  return claim !== undefined && claim.deleted === 1
}

function liveFileReferences(claims: Claim[], persons: Person[]): Set<string> {
  const refs = new Set<string>()
  for (const claim of claims) {
    if (claim.deleted !== 0) continue
    for (const id of claim.bundleFileIds) refs.add(id)
    for (const id of claim.lastSubmittedFileIds) refs.add(id)
  }
  for (const person of persons) {
    if (person.deleted !== 0) continue
    if (person.cardFrontFileId) refs.add(person.cardFrontFileId)
    if (person.cardBackFileId) refs.add(person.cardBackFileId)
  }
  return refs
}

export const CONSENT_KEY = 'cleanup.consent'
export const LAST_CLEANUP_KEY = 'cleanup.last'

export interface CleanupLog {
  at: number
  count: number
}

/** Documents the last cleanup that deleted something removed; null until one has. Set after each such run. */
export const cleanupRemoved = signal<number | null>(null)

export interface CleanupDeps {
  /** Runs before each document's delete transaction starts (test hook for the recheck). */
  beforeEach?(documentId: string): Promise<void> | void
}

/** Stores this device's consent. Only the "Xóa ngay" button may call it. Device-only: never in a backup. */
export async function grantCleanupConsent(db: AppDB, at: number): Promise<void> {
  await db.settings.put({ key: CONSENT_KEY, value: true, updatedAt: at })
}

/** The latest cleanup that deleted documents on this device, or null. */
export async function getLastCleanup(db: AppDB): Promise<CleanupLog | null> {
  const row = await db.settings.get(LAST_CLEANUP_KEY)
  const value = row?.value
  if (typeof value !== 'object' || value === null) return null
  if (!('at' in value) || !('count' in value)) return null
  return typeof value.at === 'number' && typeof value.count === 'number' ? { at: value.at, count: value.count } : null
}

let inFlight: Promise<CleanupPlan> | null = null

/**
 * Empties the bytes of deleted document and claim files (always, no consent needed). Then, only with consent on
 * this device, soft-deletes each unused document in its own transaction, rechecking the rule inside it, and
 * queues document.delete and file.delete. Single-flight: an overlapping call gets the run already in progress.
 * Returns what was removed.
 */
export function cleanupDocuments(db: AppDB, now: number, deps: CleanupDeps = {}): Promise<CleanupPlan> {
  if (inFlight) return inFlight
  inFlight = runCleanup(db, now, deps).finally(() => {
    inFlight = null
  })
  return inFlight
}

async function runCleanup(db: AppDB, now: number, deps: CleanupDeps): Promise<CleanupPlan> {
  await shrinkDeletedFiles(db)
  const removed: string[] = []
  let bytes = 0
  if (await hasConsent(db)) {
    const plan = await planCleanup(db, now)
    for (const documentId of plan.documentIds) {
      await deps.beforeEach?.(documentId)
      const freed = await deleteIfStillUnused(db, documentId, now)
      if (freed === null) continue
      removed.push(documentId)
      bytes += freed
    }
  }
  if (removed.length > 0) {
    await db.settings.put({ key: LAST_CLEANUP_KEY, value: { at: now, count: removed.length }, updatedAt: now })
    cleanupRemoved.value = removed.length
  }
  return { documentIds: removed, count: removed.length, bytes }
}

async function hasConsent(db: AppDB): Promise<boolean> {
  const row = await db.settings.get(CONSENT_KEY)
  return row?.value === true
}

/** Deleted document and claim files keep their record but lose their bytes. No op, no updatedAt change. */
async function shrinkDeletedFiles(db: AppDB): Promise<void> {
  await db.transaction('rw', db.files, async () => {
    const stale = await db.files
      .filter((f) => f.deleted === 1 && f.bytes > 0 && (f.ownerType === 'document' || f.ownerType === 'claim'))
      .toArray()
    for (const f of stale) await db.files.update(f.id, { blob: new Blob([]), bytes: 0 })
  })
}

/** Returns the bytes freed, or null when the document is no longer unused (or is gone). */
async function deleteIfStillUnused(db: AppDB, documentId: string, now: number): Promise<number | null> {
  return db.transaction('rw', db.documents, db.claims, db.persons, db.files, db.outbox, async () => {
    const doc = await db.documents.get(documentId)
    if (!doc || doc.deleted !== 0) return null
    const claims = await db.claims.toArray()
    const persons = await db.persons.toArray()
    const claimById = new Map<string, Claim>(claims.map((c) => [c.id, c]))
    const refs = liveFileReferences(claims, persons)
    if (!isUnusedCandidate(doc, claimById, now) || doc.fileIds.some((id) => refs.has(id))) return null

    const owned: StoredFile[] = []
    for (const file of await db.files.bulkGet(doc.fileIds)) {
      if (file && file.ownerType === 'document' && file.ownerId === doc.id && file.deleted === 0) owned.push(file)
    }
    const freed = owned.reduce((sum, file) => sum + file.bytes, 0)
    await purgeFiles(db, owned.map((file) => file.id), now)
    await db.documents.put({ ...doc, deleted: 1, updatedAt: now })
    await enqueue(db, { type: 'document.delete', entity: 'document', entityId: doc.id, payload: { id: doc.id } })
    return freed
  })
}
