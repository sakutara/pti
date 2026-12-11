import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { describe, expect, it, beforeEach } from 'vitest'
import { createAccount } from '../../src/data/account-repo'
import { createDraft } from '../../src/data/claims-repo'
import { savePerson } from '../../src/data/persons-repo'
import { db } from '../../src/db/db'
import { isCardExpired } from '../../src/domain/card-expiry'
import type { PersonInput } from '../../src/domain/types'
import { ExpiredCardDialog } from '../../src/ui/ExpiredCardDialog'

const TODAY = '2026-11-26'

// jsdom has no modal dialog methods.
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '')
}
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open')
}

const input = (overrides: Partial<PersonInput> = {}): PersonInput => ({
  role: 'holder', relation: 'self', memberType: 'employee', fullName: 'Nguyen Van A', dateOfBirth: '1990-01-01',
  idNumber: null, phone: null, email: null, address: null, employeeCode: null, jobTitle: null, tier: 1,
  policyholderName: null, contractCode: null, cardNumber: null, cardValidFrom: '2025-01-01', cardValidTo: '2025-12-31',
  bank: null, ...overrides,
})

async function seed(holder: Partial<PersonInput> = {}, dependent?: Partial<PersonInput>) {
  const created = await createAccount(db, input(holder), TODAY)
  if (!created.ok) throw new Error('seed holder invalid')
  if (dependent) {
    const saved = await savePerson(
      db,
      created.account.id,
      input({ role: 'dependent', relation: 'child', memberType: 'sponsored', fullName: 'Nguyen Thi B', ...dependent }),
      TODAY,
    )
    if (!saved.ok) throw new Error('seed dependent invalid')
  }
  return created
}

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()))
})

describe('isCardExpired', () => {
  it('is valid through the end date and when there is no end date', () => {
    expect(isCardExpired({ cardValidTo: TODAY }, TODAY)).toBe(false)
    expect(isCardExpired({ cardValidTo: null }, TODAY)).toBe(false)
    expect(isCardExpired({ cardValidTo: '2026-11-25' }, TODAY)).toBe(true)
  })
})

describe('createDraft', () => {
  it('refuses a person whose card has expired', async () => {
    const { holder } = await seed()
    const result = await createDraft(db, { personId: holder.id, type: 'outpatient' }, TODAY)
    expect(result).toEqual({ ok: false, errors: { personId: 'error.cardExpired' } })
    expect(await db.claims.count()).toBe(0)
  })
})

describe('ExpiredCardDialog', () => {
  it('shows one popup listing every expired card and links to the update page', async () => {
    const { account, holder } = await seed({}, {})
    render(<ExpiredCardDialog accountId={account.id} today={TODAY} />)
    const buttons = await screen.findAllByRole('button', { name: 'Cập nhật thẻ mới', hidden: true })
    expect(buttons).toHaveLength(2)
    expect(screen.getAllByRole('dialog', { hidden: true })).toHaveLength(1)
    fireEvent.click(buttons[0])
    await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull())
    expect(window.location.hash).toBe(`#/account/person/${holder.id}`)
  })

  it('stays away when every card is valid', async () => {
    const { account } = await seed({ cardValidTo: '2027-12-31' })
    render(<ExpiredCardDialog accountId={account.id} today={TODAY} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull()
  })
})
