import { useState } from 'preact/hooks'
import { gmailEnabled } from '../config'
import { disablePtiMail, ptiMailState, type PtiMailState } from '../data/pti-check'
import { db } from '../db/db'
import { t } from '../i18n'
import { todayIso } from '../lib/dates'
import { formatDateVi } from '../lib/format-date'
import { useLive } from './DocumentCard'
import { IconButton } from './IconButton'
import { usePtiCheck } from './usePtiCheck'

const LINK =
  'inline-flex min-h-11 items-center text-fluid-sm font-medium text-accent underline focus-visible:outline-2 focus-visible:outline-accent'

function checkedAt(ms: number): string {
  const d = new Date(ms)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${time} ${formatDateVi(todayIso(d))}`
}

/**
 * The on/off switch of the PTI email check, in Tài khoản. Off by default. Turning it on first says what will be read;
 * Google's window opens only from "Tiếp tục". Hidden when no client ID is configured.
 */
export function PtiMailSettings() {
  const state = useLive<PtiMailState>(() => ptiMailState(db), [])
  const [explain, setExplain] = useState(false)
  const enabled = state?.enabled ?? false
  const { ready, busy, error, start } = usePtiCheck(explain || enabled)

  if (!gmailEnabled() || state === undefined) return null

  return (
    <section aria-labelledby="pti-mail-heading" class="grid gap-3 rounded-xl border border-surface-2 p-4">
      <h2 id="pti-mail-heading" class="text-fluid-lg font-semibold text-ink">
        {t('pti.title')}
      </h2>
      <p class="text-fluid-sm text-ink-muted">{t('pti.summary')}</p>
      <p role="status" class="text-fluid-sm font-medium text-ink">
        {t(enabled ? 'pti.on' : 'pti.off')}
      </p>

      {enabled ? (
        <>
          <p class="text-fluid-sm text-ink-muted">
            {state.lastCheckedAt === null ? t('pti.neverChecked') : t('pti.lastChecked', { time: checkedAt(state.lastCheckedAt) })}
          </p>
          <IconButton icon="sync" label={t(busy ? 'pti.checking' : 'pti.checkNow')} showLabel variant="primary" disabled={!ready || busy} onClick={() => start()} />
          <IconButton
            icon="plug-off"
            label={t('pti.disable')}
            showLabel
            onClick={() => {
              setExplain(false)
              void disablePtiMail(db)
            }}
          />
          <p class="text-fluid-sm text-ink-muted">{t('pti.disableNote')}</p>
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" class={LINK}>
            {t('pti.revoke')}
          </a>
        </>
      ) : explain ? (
        <>
          <p class="text-fluid-sm text-ink">{t('pti.explain')}</p>
          <a href="/privacy/" class={LINK}>
            {t('gmail.connect.privacy')}
          </a>
          <IconButton icon="gmail-connect" label={t('gmail.connect.continue')} showLabel variant="primary" disabled={!ready || busy} onClick={() => start(true)} />
        </>
      ) : (
        <IconButton icon="mail-open" label={t('pti.enable')} showLabel onClick={() => setExplain(true)} />
      )}

      {error !== null && (
        <p role="alert" class="text-fluid-sm text-red-600 dark:text-red-400">
          {t(error)}
        </p>
      )}
    </section>
  )
}
