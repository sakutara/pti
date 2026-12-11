import { useEffect, useState } from 'preact/hooks'
import { connectRead, GmailSessionError, readToken } from '../data/gmail-session'
import { enablePtiMail, runCheck } from '../data/pti-check'
import { db } from '../db/db'
import { TokenExpiredError } from '../lib/gmail'
import { GisError, loadGis } from '../lib/gis'

function messageOf(error: unknown): string {
  if (error instanceof GisError && error.code === 'consent_denied') return 'pti.denied'
  if ((error instanceof GisError || error instanceof GmailSessionError) && error.code === 'offline') return 'pti.offline'
  if (error instanceof TokenExpiredError) return 'pti.expired'
  return 'pti.failed'
}

/**
 * The tap that checks PTI mail. `start` must be called straight from the tap: without a token it opens Google's window,
 * which the browser only allows then. Set `preload` when a start button is on screen so the library is ready.
 */
export function usePtiCheck(preload: boolean) {
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!preload) return
    let alive = true
    // Offline the library cannot load; the tap then reports that a connection is needed.
    const done = () => {
      if (alive) setReady(true)
    }
    loadGis().then(done, done)
    return () => {
      alive = false
    }
  }, [preload])

  /** With `enable`, switches the feature on once permission is granted. */
  function start(enable = false) {
    if (busy) return
    setBusy(true)
    setError(null)
    const permitted = readToken() === null ? connectRead() : Promise.resolve()
    permitted
      .then(async () => {
        if (enable) await enablePtiMail(db)
        const token = readToken()
        if (token !== null) await runCheck(db, token)
      })
      .catch((e: unknown) => setError(messageOf(e)))
      .finally(() => setBusy(false))
  }

  return { ready, busy, error, start }
}
