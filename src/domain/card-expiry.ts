import type { Person } from './types'

/** A card is expired from the day after `cardValidTo`. A card with no end date never expires. */
export function isCardExpired(person: Pick<Person, 'cardValidTo'>, today: string): boolean {
  return !!person.cardValidTo && person.cardValidTo < today
}
