import type { AppDB } from '../db/db'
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
