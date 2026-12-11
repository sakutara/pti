/**
 * When the PTI mail check is due: once for every Monday-to-Friday 18:00 (device time). Public holidays are not
 * excluded, like working-days.ts.
 */
const CHECK_HOUR = 18

const isWorkingDay = (d: Date) => d.getDay() >= 1 && d.getDay() <= 5

const slotOn = (now: Date, offsetDays: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, CHECK_HOUR)

/** The latest slot that is not after `now`. */
export function dueSlot(now: Date): Date {
  for (let back = 0; ; back++) {
    const slot = slotOn(now, -back)
    if (isWorkingDay(slot) && slot <= now) return slot
  }
}

/** The first slot after `now`. */
export function nextSlot(now: Date): Date {
  for (let ahead = 0; ; ahead++) {
    const slot = slotOn(now, ahead)
    if (isWorkingDay(slot) && slot > now) return slot
  }
}

export function isDue(lastCheckedAt: number | null, now: Date): boolean {
  return lastCheckedAt === null || lastCheckedAt < dueSlot(now).getTime()
}
