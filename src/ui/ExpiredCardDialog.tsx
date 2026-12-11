import { useEffect, useRef, useState } from 'preact/hooks'
import { listPersons } from '../data/persons-repo'
import { db } from '../db/db'
import { isCardExpired } from '../domain/card-expiry'
import type { Person } from '../domain/types'
import { t } from '../i18n'
import { todayIso } from '../lib/dates'
import { formatDateVi } from '../lib/format-date'
import { navigate } from '../router'
import { IconButton } from './IconButton'

/**
 * One popup listing every expired card. It checks once, when it mounts: the app mounts it when the local account is
 * first available, so it appears at most once each time the app is opened.
 */
export function ExpiredCardDialog({ accountId, today = todayIso() }: { accountId: string; today?: string }) {
  const [expired, setExpired] = useState<Person[]>([])
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let alive = true
    listPersons(db, accountId)
      .then((persons) => {
        if (alive) setExpired(persons.filter((p) => isCardExpired(p, today)))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (expired.length > 0) dialogRef.current?.showModal()
  }, [expired])

  if (expired.length === 0) return null

  const close = () => {
    dialogRef.current?.close()
    setExpired([])
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="expired-card-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      class="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md rounded-xl bg-surface p-4 text-ink backdrop:bg-black/60"
    >
      <h2 id="expired-card-title" class="text-fluid-lg font-semibold">
        {t('cardExpiry.title')}
      </h2>
      <p class="mt-1 text-fluid-sm text-ink-muted">{t('cardExpiry.body')}</p>
      <ul class="mt-3 flex flex-col gap-3">
        {expired.map((person) => (
          <li key={person.id} class="flex flex-col gap-2 rounded-xl bg-surface-2 p-3">
            <span class="text-fluid-base font-medium">{person.fullName}</span>
            <span class="text-fluid-sm text-red-600 dark:text-red-400">
              {t('cardExpiry.date', { date: formatDateVi(person.cardValidTo!) })}
            </span>
            <IconButton
              icon="card"
              label={t('cardExpiry.update')}
              showLabel
              variant="primary"
              onClick={() => {
                close()
                navigate(`/account/person/${person.id}`)
              }}
            />
          </li>
        ))}
      </ul>
      <div class="mt-3 flex justify-end">
        <IconButton icon="close" label={t('cardExpiry.later')} showLabel onClick={close} />
      </div>
    </dialog>
  )
}
