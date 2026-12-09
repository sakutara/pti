import { useEffect, useState } from 'preact/hooks'
import { db } from '../db/db'
import {
  CONSENT_KEY,
  cleanupDocuments,
  cleanupRemoved,
  grantCleanupConsent,
  planCleanup,
  type CleanupPlan,
} from '../data/document-cleanup'
import { t } from '../i18n'
import { IconButton } from './IconButton'
import { formatSize } from './ClaimEndActions'
import { requestBackupFocus } from './BackupSection'

const TITLE_ID = 'cleanup-notice-title'

/**
 * Trang chủ notice about unused documents. Without this device's consent it shows the first-time box and deletes
 * nothing; "Xóa ngay" is the only way to consent. After a cleanup that deleted documents it shows a dismissible
 * status line.
 */
export function CleanupNotice() {
  const [plan, setPlan] = useState<CleanupPlan | null>(null)
  const [busy, setBusy] = useState(false)
  // Count from this session's "Xóa ngay"; null until then. The shared signal covers automatic cleanups.
  const [removed, setRemoved] = useState<number | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        if ((await db.settings.get(CONSENT_KEY))?.value === true) return
        const found = await planCleanup(db, Date.now())
        if (active && found.count > 0) setPlan(found)
      } catch {
        // The notice is advisory; a failed read leaves nothing shown.
      }
    })()
    return () => {
      active = false
    }
  }, [])

  async function deleteNow() {
    setBusy(true)
    try {
      const now = Date.now()
      await grantCleanupConsent(db, now)
      const result = await cleanupDocuments(db, now)
      setRemoved(result.count)
      setPlan(null)
    } catch {
      // Nothing is reported as removed; the box stays so the user can try again.
    } finally {
      setBusy(false)
    }
  }

  function dismissStatus() {
    setRemoved(null)
    cleanupRemoved.value = null
  }

  const statusCount = removed ?? cleanupRemoved.value

  if (plan) {
    return (
      <section role="region" aria-labelledby={TITLE_ID} class="flex flex-col gap-2 rounded-xl bg-surface-2 px-gutter py-4">
        <h3 id={TITLE_ID} class="text-fluid-base font-semibold text-ink">
          {t('documents.cleanup.title')}
        </h3>
        <p class="text-fluid-sm text-ink-muted">
          {t('documents.cleanup.body', { count: plan.count, size: formatSize(plan.bytes) })}
        </p>
        <div class="flex flex-wrap gap-2">
          <IconButton
            icon="download"
            label={t('documents.cleanup.backup')}
            showLabel
            onClick={() => {
              window.location.hash = '#/account'
              requestBackupFocus()
            }}
          />
          <IconButton
            icon="trash"
            label={t('documents.cleanup.deleteNow')}
            showLabel
            variant="danger"
            disabled={busy}
            onClick={() => void deleteNow()}
          />
        </div>
      </section>
    )
  }

  if (statusCount && statusCount > 0) {
    return (
      <div role="status" class="flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-gutter py-3">
        <p class="text-fluid-sm text-ink">{t('documents.cleanup.removedNotice', { count: statusCount })}</p>
        <IconButton icon="close" label={t('common.close')} showLabel onClick={dismissStatus} />
      </div>
    )
  }

  return null
}
