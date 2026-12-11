import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../src/db/db'
import { assignUpdate, disablePtiMail, dismissUpdate, enablePtiMail, markClaimSeen, ptiMailState, runCheck } from '../../src/data/pti-check'
import { listClaimEvents, undoOutcome } from '../../src/data/claims-repo'
import { exportBackup } from '../../src/data/backup'
import type { Claim } from '../../src/domain/claim-types'
import type { Person } from '../../src/domain/types'
import { CLAIM_NO, receivedHtml, receivedSubject, settlementHtml, settlementSubject } from '../fixtures/pti-mail'

const NOW = new Date(2026, 10, 9, 19)
const DAY = 86_400_000

interface Mail { id: string; subject: string; html: string; at: number }
let inbox: Mail[] = []
let listed: URL[] = []

const receipt = (over: Partial<Mail> = {}): Mail => ({ id: 'r1', subject: receivedSubject, html: receivedHtml(), at: 1_000, ...over })
const settlement = (paid = '500,000', over: Partial<Mail> = {}): Mail => ({ id: 's1', subject: settlementSubject, html: settlementHtml({ paid }), at: 2_000, ...over })

function fakeGmail() {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input)
    const id = url.pathname.split('/messages/')[1]
    if (!id) {
      listed.push(url)
      return new Response(JSON.stringify({ messages: inbox.map((m) => ({ id: m.id })) }))
    }
    const m = inbox.find((x) => x.id === id)!
    return new Response(JSON.stringify({
      id: m.id,
      threadId: `t-${m.id}`,
      internalDate: String(m.at),
      payload: {
        mimeType: 'text/html',
        headers: [{ name: 'From', value: 'pticare@pti.com.vn' }, { name: 'Subject', value: m.subject }],
        body: { data: Buffer.from(m.html).toString('base64url') },
      },
    }))
  }))
}

async function addClaim(over: Partial<Claim> = {}): Promise<void> {
  await db.claims.put({
    id: 'c1', personId: 'p1', type: 'outpatient', status: 'submitted', treatmentDate: '2026-11-02', admissionDate: null,
    totalClaimed: 500_000, approvedAmount: null, rejectionReason: null, submittedAt: 500, archivedAt: null,
    archivedDocuments: [], bundleFileIds: [], lastSubmittedFileIds: [], updatedAt: 1, deleted: 0, ...over,
  } as unknown as Claim)
  await db.claimEvents.put({ id: `e-${over.id ?? 'c1'}`, claimId: over.id ?? 'c1', at: 500, status: 'submitted', note: '', amount: null, updatedAt: 1, deleted: 0 })
}

const claim = async (id = 'c1') => (await db.claims.get(id))!
const updates = () => db.ptiUpdates.toArray()

beforeEach(async () => {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
  await db.persons.put({ id: 'p1', fullName: 'Nguyễn Văn A', employeeCode: '10000001', updatedAt: 1, deleted: 0 } as Person)
  inbox = []
  listed = []
  fakeGmail()
  await enablePtiMail(db)
})

afterEach(() => vi.unstubAllGlobals())

describe('pti-email-updates check', () => {
  it('pti-email-updates.switch.enable: the first check looks back 90 days', async () => {
    await runCheck(db, 'tok', NOW)
    expect(listed[0].searchParams.get('q')).toBe(`from:pticare@pti.com.vn after:${Math.floor((NOW.getTime() - 90 * DAY) / 1000)}`)
    expect((await ptiMailState(db)).lastCheckedAt).toBe(NOW.getTime())
  })

  it('pti-email-updates.apply.received: keeps the number, the status, and adds one event', async () => {
    await addClaim()
    inbox = [receipt()]
    await runCheck(db, 'tok', NOW)
    expect(await claim()).toMatchObject({ status: 'submitted', ptiClaimNo: CLAIM_NO })
    const events = await listClaimEvents(db, 'c1')
    expect(events).toHaveLength(2)
    expect(events[1].note).toContain(CLAIM_NO)
    expect(await updates()).toMatchObject([{ id: 'r1', claimId: 'c1', outcome: 'applied', seen: 0 }])
  })

  it('pti-email-updates.apply.approved: processes the older mail first and approves', async () => {
    await addClaim()
    inbox = [settlement(), receipt()]
    await runCheck(db, 'tok', NOW)
    expect(await claim()).toMatchObject({ status: 'approved', approvedAmount: 500_000, ptiClaimNo: CLAIM_NO })
  })

  it('pti-email-updates.apply.partial: partly approved with a reason, and it can be undone', async () => {
    await addClaim()
    inbox = [settlement('400,000')]
    await runCheck(db, 'tok', NOW)
    expect(await claim()).toMatchObject({ status: 'partially_approved', approvedAmount: 400_000 })
    expect((await claim()).rejectionReason).toBeTruthy()
    expect((await undoOutcome(db, 'c1')).ok).toBe(true)
    expect((await claim()).status).toBe('submitted')
  })

  it('moves a claim waiting for more documents through submitted to the outcome', async () => {
    await addClaim({ status: 'need_info' })
    inbox = [settlement()]
    await runCheck(db, 'tok', NOW)
    expect((await claim()).status).toBe('approved')
  })

  it('pti-email-updates.apply.ambiguous: changes nothing until the user picks', async () => {
    await addClaim()
    await addClaim({ id: 'c2' })
    inbox = [settlement()]
    await runCheck(db, 'tok', NOW)
    expect((await claim()).status).toBe('submitted')
    expect(await updates()).toMatchObject([{ outcome: 'review', claimId: null }])

    expect((await assignUpdate(db, 's1', 'c2')).ok).toBe(true)
    expect((await claim('c2')).status).toBe('approved')
    expect((await claim()).status).toBe('submitted')
    expect(await updates()).toMatchObject([{ outcome: 'applied', claimId: 'c2' }])
  })

  it('pti-email-updates.apply.unknown: records the message and changes no claim', async () => {
    await addClaim()
    inbox = [receipt({ subject: 'Thông báo khác' })]
    await runCheck(db, 'tok', NOW)
    expect((await claim()).status).toBe('submitted')
    expect(await updates()).toMatchObject([{ outcome: 'unknown', seen: 0 }])
  })

  it('pti-email-updates.apply.once: a message seen before does nothing', async () => {
    await addClaim()
    inbox = [receipt()]
    await runCheck(db, 'tok', NOW)
    await markClaimSeen(db, 'c1')
    await runCheck(db, 'tok', new Date(NOW.getTime() + DAY))
    expect(await listClaimEvents(db, 'c1')).toHaveLength(2)
    expect(await updates()).toMatchObject([{ seen: 1 }])
  })

  it('pti-email-updates.storage.minimal: no account number or body in storage or in a backup', async () => {
    await addClaim()
    inbox = [settlement()]
    await runCheck(db, 'tok', NOW)
    const stored = JSON.stringify(await Promise.all(db.tables.filter((t) => t.name !== 'files').map((t) => t.toArray())))
    expect(stored).not.toContain('9990001112223')
    expect(stored).not.toContain('tracking.example.invalid')
    const { blob } = await exportBackup(db)
    expect(Buffer.from(await blob.arrayBuffer()).toString('latin1')).not.toContain('ptiUpdates')
  })

  it('pti-email-updates.schedule.failed: a failed check keeps the old check time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
    await expect(runCheck(db, 'tok', NOW)).rejects.toThrow()
    expect((await ptiMailState(db)).lastCheckedAt).toBeNull()
  })

  it('pti-email-updates.switch.default-off: a check does nothing while off', async () => {
    await disablePtiMail(db)
    inbox = [receipt()]
    await runCheck(db, 'tok', NOW)
    expect(listed).toEqual([])
    expect(await updates()).toEqual([])
  })

  it('pti-email-updates.switch.disable: deletes the updates and check time, keeps the claim', async () => {
    await addClaim()
    inbox = [settlement()]
    await runCheck(db, 'tok', NOW)
    await disablePtiMail(db)
    expect(await updates()).toEqual([])
    expect(await ptiMailState(db)).toEqual({ enabled: false, lastCheckedAt: null })
    expect((await claim()).status).toBe('approved')
    expect(await listClaimEvents(db, 'c1')).toHaveLength(2)
  })

  it('dismissing keeps the message from coming back', async () => {
    inbox = [receipt()]
    await runCheck(db, 'tok', NOW)
    await dismissUpdate(db, 'r1')
    await runCheck(db, 'tok', new Date(NOW.getTime() + DAY))
    expect(await updates()).toMatchObject([{ outcome: 'dismissed', seen: 1 }])
  })
})
