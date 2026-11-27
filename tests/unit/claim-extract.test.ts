import { describe, expect, it } from 'vitest'
import { extractClaim, type ExtractInput } from '../../src/domain/claim-extract'
import type { Facility } from '../../src/domain/facilities-schema'
import docs from '../fixtures/ocr-docs.json'

const TODAY = '2026-11-27'

function facility(id: string, name: string, blacklisted = false): Facility {
  return {
    id,
    name,
    nameEn: null,
    phone: null,
    address: 'Hà Nội',
    provinceCode: null,
    provinceName: null,
    hours: null,
    specialty: null,
    inpatient: true,
    outpatient: true,
    dental: false,
    blacklisted,
    network: 'pti',
  }
}

const FACILITIES: Facility[] = [
  facility('f1', 'Bệnh viện Đa khoa Mẫu Hà Nội'),
  facility('f2', 'Phòng khám Đa khoa Mẫu An Bình'),
  facility('f3', 'Bệnh viện Mẫu loại trừ', true),
]

function page(id: string, category: ExtractInput['category'], lines: string[], docDate: string | null = null): ExtractInput {
  return { id, category, lines, docDate }
}

describe('extractClaim', () => {
  it('document-ocr.extract-claim.inpatient: reads a discharge paper as an inpatient claim', () => {
    const result = extractClaim([page('d', 'discharge', docs.discharge)], FACILITIES, TODAY)
    expect(result).toEqual({
      type: 'inpatient',
      treatmentDate: '2026-11-10',
      admissionDate: '2026-11-10',
      dischargeDate: '2026-11-14',
      facilityId: 'f1',
      facilityName: 'Bệnh viện Đa khoa Mẫu Hà Nội',
      diagnosis: 'K35.8 - Viêm ruột thừa cấp',
      reason: 'Viêm ruột thừa cấp',
      daysOff: 10,
      flags: { surgery: true, multiDayTreatment: true },
    })
  })

  it('document-ocr.extract-claim.dental: reads a dental sheet as a dental claim', () => {
    const result = extractClaim([page('t', 'dental-record', docs.dental)], FACILITIES, TODAY)
    expect(result).toEqual({
      type: 'dental',
      treatmentDate: '2026-10-20',
      admissionDate: null,
      dischargeDate: null,
      facilityId: null,
      facilityName: 'NHA KHOA MẪU SÀI GỒN',
      diagnosis: 'Sâu răng 36, viêm tủy',
      reason: 'Sâu răng 36',
      daysOff: null,
      flags: { rootCanalOrExtraction: true },
    })
  })

  it('reads a prescription and an e-invoice as an outpatient claim', () => {
    const result = extractClaim(
      [page('p', 'prescription', docs.prescription), page('i', 'invoice', docs.einvoice)],
      FACILITIES,
      TODAY,
    )
    expect(result).toMatchObject({
      type: 'outpatient',
      treatmentDate: '2026-11-15',
      facilityId: 'f1',
      diagnosis: 'J02.9 - Viêm họng cấp, không xác định',
      reason: 'Viêm họng cấp',
      daysOff: null,
      flags: {},
    })
  })

  it('reads a lab result and a receipt as an outpatient claim at facility f2', () => {
    const result = extractClaim(
      [page('l', 'lab-result', docs.labresult), page('r', 'invoice', docs.receipt)],
      FACILITIES,
      TODAY,
    )
    expect(result).toMatchObject({
      type: 'outpatient',
      treatmentDate: '2026-10-04',
      facilityId: 'f2',
      facilityName: 'Phòng khám Đa khoa Mẫu An Bình',
    })
  })

  it('ignores a treatment date after today', () => {
    const result = extractClaim(
      [page('p', 'prescription', ['BỆNH VIỆN ĐA KHOA MẪU HÀ NỘI', 'ĐƠN THUỐC', 'Ngày khám: 01/01/2030'])],
      FACILITIES,
      TODAY,
    )
    expect(result.treatmentDate).toBeNull()
  })

  it('flags a public facility from its printed name when the dataset has no match', () => {
    const result = extractClaim([page('p', 'prescription', ['Bệnh viện Đa khoa tỉnh Mẫu'])], FACILITIES, TODAY)
    expect(result.facilityId).toBeNull()
    expect(result.facilityName).toBe('Bệnh viện Đa khoa tỉnh Mẫu')
    expect(result.flags.publicFacility).toBe(true)
  })

  it('does not flag a private hospital as public', () => {
    const result = extractClaim([page('p', 'prescription', ['Bệnh viện Quốc tế Mẫu'])], FACILITIES, TODAY)
    expect(result.flags.publicFacility).toBeFalsy()
  })

  it('never matches a blacklisted facility', () => {
    const result = extractClaim([page('p', 'prescription', ['Bệnh viện Mẫu loại trừ'])], FACILITIES, TODAY)
    expect(result.facilityId).toBeNull()
  })

  it('classifies a discharge with a delivery as maternity', () => {
    const result = extractClaim(
      [page('d', 'discharge', [...docs.discharge, 'Phương pháp: Mổ lấy thai'])],
      FACILITIES,
      TODAY,
    )
    expect(result.type).toBe('maternity')
  })
})
