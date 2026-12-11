import { describe, expect, it } from 'vitest'
import { dueSlot, isDue, nextSlot } from '../../src/domain/check-schedule'

// Local time. 2026-11-02 is a Monday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute)

describe('pti-email-updates.schedule', () => {
  it('pti-email-updates.schedule.due: checked Monday 18:05, opened Tuesday 18:01', () => {
    expect(isDue(at(2, 18, 5).getTime(), at(3, 18, 1))).toBe(true)
  })
  it('not due again before the next 18:00', () => {
    expect(isDue(at(2, 18, 5).getTime(), at(3, 17, 59))).toBe(false)
  })
  it('pti-email-updates.schedule.not-due: checked Friday 18:05, opened Sunday', () => {
    expect(isDue(at(6, 18, 5).getTime(), at(8, 20))).toBe(false)
  })
  it('never checked is due', () => {
    expect(isDue(null, at(2, 9))).toBe(true)
  })
  it('the slot of a Monday morning is the previous Friday', () => {
    expect(dueSlot(at(9, 9))).toEqual(at(6, 18))
  })
  it('the next slot after Friday evening is Monday 18:00', () => {
    expect(nextSlot(at(6, 19))).toEqual(at(9, 18))
  })
})
