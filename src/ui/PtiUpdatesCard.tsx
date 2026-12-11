import { useState } from 'preact/hooks'
import { gmailEnabled } from '../config'
import { assignUpdate, dismissUpdate, ptiMailState } from '../data/pti-check'
import { threadUrl } from '../data/send-claim'
import { db } from '../db/db'
import { isDue } from '../domain/check-schedule'
import type { Claim } from '../domain/claim-types'
import type { PtiUpdate } from '../domain/pti-update'
import type { Person } from '../domain/types'
import { t } from '../i18n'
import { formatDateVi } from '../lib/format-date'
import { formatVnd } from '../lib/money'
import { useLive } from './DocumentCard'
import { IconButton } from './IconButton'
import { usePtiCheck } from './usePtiCheck'

const LINK =
  'inline-flex min-h-11 items-center text-fluid-sm font-medium text-accent underline focus-visible:outline-2 focus-visible:outline-accent'

interface Data {
  enabled: boolean
  due: boolean
  updates: PtiUpdate[]
  claims: Claim[]
  persons: Person[]
}

async function read(): Promise<Data> {
  const [state, updates, claims, persons] = await Promise.all([
    ptiMailState(db),
    db.ptiUpdates.filter((u) => u.seen === 0).toArray(),
    db.claims.filter((c) => c.deleted === 0).toArray(),
    db.persons.toArray(),
  ])
  updates.sort((a, b) => b.receivedAt - a.receivedAt)
  return { enabled: state.enabled, due: state.enabled && isDue(state.lastCheckedAt, new Date()), updates, claims, persons }
}

/** A notice the app could not place: the user picks the claim, or waves it away. */
function Review({ update, claims, name }: { update: PtiUpdate; claims: Claim[]; name: (c: Claim) => string }) {
  const [chosen, setChosen] = useState('')
  const [error, setError] = useState<string | null>(null)
  const open = claims.filter((c) => c.submittedAt !== null && (c.archivedAt ?? null) === null && c.status !== 'draft' && c.status !== 'ready')
  const params = { claimNo: update.claimNo ?? '', name: update.insuredName ?? '', amount: formatVnd(update.paid ?? 0) }

  async function assign() {
    const result = await assignUpdate(db, update.id, chosen)
    setError(result.ok ? null : Object.values(result.errors)[0])
  }

  return (
    <>
      <p class="text-fluid-sm text-ink">{t(`pti.item.review.${update.kind}`, params)}</p>
      {open.length > 0 && (
        <div class="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('pti.pickClaim')}
            value={chosen}
            onChange={(e) => setChosen(e.currentTarget.value)}
            class="min-h-11 min-w-0 flex-1 rounded-xl bg-surface px-3 text-fluid-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <option value="">{t('pti.pickClaim')}</option>
            {open.map((c) => (
              <option key={c.id} value={c.id}>
                {`${name(c)} · ${t(`claim.type.${c.type}`)} · ${formatDateVi(c.treatmentDate)} · ${formatVnd(c.totalClaimed)}`}
              </option>
            ))}
          </select>
          <IconButton icon="check" label={t('pti.assign')} showLabel disabled={chosen === ''} onClick={() => void assign()} />
        </div>
      )}
      {error !== null && (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {t(error)}
        </p>
      )}
    </>
  )
}

/** Home page: offers the check when it is due, and lists the news from PTI that has not been seen. */
export function PtiUpdatesCard() {
  const data = useLive<Data>(read, [])
  const offer = gmailEnabled() && (data?.due ?? false)
  const { ready, busy, error, start } = usePtiCheck(offer)

  if (!data || !data.enabled || (!offer && data.updates.length === 0)) return null

  const name = (c: Claim) => data.persons.find((p) => p.id === c.personId)?.fullName ?? ''

  return (
    <section aria-labelledby="pti-updates-heading" class="flex flex-col gap-3 rounded-xl bg-surface-2 px-gutter py-4">
      <h2 id="pti-updates-heading" class="text-fluid-base font-semibold text-ink">
        {t('pti.updatesTitle')}
      </h2>

      {offer && (
        <>
          <p class="text-fluid-sm text-ink-muted">{t('pti.due')}</p>
          <IconButton icon="sync" label={t(busy ? 'pti.checking' : 'pti.check')} showLabel variant="primary" disabled={!ready || busy} onClick={() => start()} />
        </>
      )}
      {error !== null && (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {t(error)}
        </p>
      )}

      {data.updates.length > 0 && (
        <ul class="flex flex-col gap-3">
          {data.updates.map((update) => {
            const claim = data.claims.find((c) => c.id === update.claimId)
            if (update.outcome === 'applied') {
              if (!claim) return null
              const params = { name: name(claim), type: t(`claim.type.${claim.type}`), status: t(`claim.status.${claim.status}`) }
              return (
                <li key={update.id}>
                  <a href={`#/claims/${claim.id}`} class={LINK}>
                    {t(update.kind === 'received' ? 'pti.item.received' : 'pti.item.applied', params)}
                  </a>
                </li>
              )
            }
            return (
              <li key={update.id} class="flex flex-col gap-1">
                {update.outcome === 'review' ? (
                  <Review update={update} claims={data.claims} name={name} />
                ) : (
                  <p class="text-fluid-sm text-ink">{t('pti.item.unknown')}</p>
                )}
                <div class="flex flex-wrap items-center gap-3">
                  <a href={threadUrl(update.threadId)} target="_blank" rel="noopener noreferrer" class={LINK}>
                    {t('pti.openMail')}
                  </a>
                  <IconButton icon="close" label={t('pti.dismiss')} showLabel onClick={() => void dismissUpdate(db, update.id)} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
