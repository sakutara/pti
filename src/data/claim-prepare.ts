/*
 * Chuẩn bị hồ sơ từ các trang đã đọc: điền loại, ngày, cơ sở, chẩn đoán, lý do, số ngày nghỉ và cờ của claim.
 * Chỉ ghi các trường tìm được; một `updateClaim` duy nhất, nên có một `claim.upsert` trong outbox.
 */
import type { AppDB } from '../db/db'
import type { Facility } from '../domain/facilities-schema'
import type { ClaimType } from '../domain/claim-types'
import { extractClaim, type ExtractInput } from '../domain/claim-extract'
import { getClaim, listClaimDocuments, updateClaim, type ClaimPatch, type ClaimResult } from './claims-repo'

/** Số trang của hồ sơ và số trang còn đang chờ đọc. */
export async function readingProgress(db: AppDB, claimId: string): Promise<{ total: number; pending: number }> {
  const docs = await listClaimDocuments(db, claimId)
  return { total: docs.length, pending: docs.filter((d) => d.ocrStatus === 'pending').length }
}

/**
 * Điền hồ sơ từ các trang có chữ đã đọc. Trường nào không tìm được thì giữ nguyên; `optical` của người phụ thuộc
 * được chuyển thành `outpatient`. Hóa đơn vẫn chờ xác nhận số tiền (không đổi `amountConfirmed`).
 */
export async function prepareClaim(
  db: AppDB,
  claimId: string,
  facilities: readonly Facility[],
  today: string,
): Promise<ClaimResult> {
  const claim = await getClaim(db, claimId)
  if (!claim) return { ok: false, errors: { id: 'error.claimNotFound' } }

  const docs = await listClaimDocuments(db, claimId)
  const inputs: ExtractInput[] = docs.flatMap((d) =>
    d.ocrText === null ? [] : [{ id: d.id, category: d.category, lines: d.ocrText.split('\n'), docDate: d.docDate }],
  )
  const s = extractClaim(inputs, facilities, today)

  const person = await db.persons.get(claim.personId)
  const type: ClaimType = s.type === 'optical' && person?.memberType !== 'employee' ? 'outpatient' : s.type

  const patch: ClaimPatch = { type, flags: { ...claim.flags, ...s.flags }, wizardStep: 2 }
  if (s.treatmentDate !== null) patch.treatmentDate = s.treatmentDate
  if (s.admissionDate !== null) patch.admissionDate = s.admissionDate
  if (s.dischargeDate !== null) patch.dischargeDate = s.dischargeDate
  if (s.facilityName !== null) {
    patch.facilityName = s.facilityName
    patch.facilityId = s.facilityId
  }
  if (s.diagnosis !== null) patch.diagnosis = s.diagnosis
  if (s.reason !== null) patch.reason = s.reason
  if (s.daysOff !== null) patch.daysOff = s.daysOff

  return updateClaim(db, claimId, patch)
}
