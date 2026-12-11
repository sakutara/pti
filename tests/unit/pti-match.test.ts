import { describe, expect, it } from 'vitest'
import { decide, matchNotice } from '../../src/domain/pti-match'
import type { Claim } from '../../src/domain/claim-types'
import type { PtiNotice } from '../../src/domain/pti-mail'

const persons = [
  { id: 'p1', fullName: 'Nguyễn Văn A', employeeCode: '10000001' },
  { id: 'p2', fullName: 'Nguyễn Thị Đào', employeeCode: null },
]

const claim = (over: Partial<Claim>): Claim =>
  ({ id: 'c1', personId: 'p1', status: 'submitted', treatmentDate: '2026-11-02', admissionDate: null, totalClaimed: 500_000, submittedAt: 1, archivedAt: null, deleted: 0, ...over }) as Claim

const received: PtiNotice = { kind: 'received', claimNo: 'N1', insuredName: 'NGUYEN VAN A', employeeCode: '10000001', noticeDate: '2026-11-04', incidentDate: '2026-11-02', claimed: null, paid: null }
const settlement: PtiNotice = { ...received, kind: 'settlement', incidentDate: null, claimed: 500_000, paid: 500_000 }
const ids = (list: Claim[]) => list.map((c) => c.id)

describe('matchNotice', () => {
  it('pti-email-updates.apply.received: matches person and incident date', () => {
    expect(ids(matchNotice(received, [claim({}), claim({ id: 'c2', treatmentDate: '2026-10-01' })], persons))).toEqual(['c1'])
  })
  it('matches a name written without diacritics, đ included', () => {
    const n = { ...received, insuredName: 'NGUYEN THI DAO' }
    expect(ids(matchNotice(n, [claim({ personId: 'p2' })], persons))).toEqual(['c1'])
  })
  it('rejects a different employee code', () => {
    expect(matchNotice({ ...received, employeeCode: '999' }, [claim({})], persons)).toEqual([])
  })
  it('the PTI claim number wins over everything else', () => {
    const list = [claim({}), claim({ id: 'c2', treatmentDate: '2026-01-01', ptiClaimNo: 'N1' })]
    expect(ids(matchNotice(received, list, persons))).toEqual(['c2'])
  })
  it('a settlement matches by claimed amount and skips claims holding another number', () => {
    const list = [claim({}), claim({ id: 'c2', ptiClaimNo: 'OTHER' }), claim({ id: 'c3', totalClaimed: 1 })]
    expect(ids(matchNotice(settlement, list, persons))).toEqual(['c1'])
  })
  it('pti-email-updates.apply.ambiguous: returns every candidate', () => {
    expect(matchNotice(settlement, [claim({}), claim({ id: 'c2' })], persons)).toHaveLength(2)
  })
  it('prefers a claim still waiting over one that already has an outcome', () => {
    expect(ids(matchNotice(settlement, [claim({ id: 'old', status: 'paid' }), claim({})], persons))).toEqual(['c1'])
  })
  it('ignores drafts, archived and deleted claims', () => {
    const list = [claim({ status: 'draft', submittedAt: null }), claim({ archivedAt: 5 }), claim({ deleted: 1 })]
    expect(matchNotice(settlement, list, persons)).toEqual([])
  })
})

describe('decide', () => {
  it('pti-email-updates.apply.received: a submitted claim gets a receipt', () => {
    expect(decide(received, claim({}))).toBe('received')
  })
  it('pti-email-updates.apply.approved: paid equals the total', () => {
    expect(decide(settlement, claim({}))).toBe('approve')
  })
  it('pti-email-updates.apply.partial: paid is lower', () => {
    expect(decide({ ...settlement, paid: 400_000 }, claim({}))).toBe('partial')
  })
  it('asks the user when PTI pays more than the claim', () => {
    expect(decide({ ...settlement, paid: 900_000 }, claim({}))).toBe('review')
  })
  it('only links a claim that already has an outcome', () => {
    expect(decide(settlement, claim({ status: 'approved' }))).toBe('link')
    expect(decide(received, claim({ status: 'paid' }))).toBe('link')
  })
})
