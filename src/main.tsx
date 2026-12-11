import { render } from 'preact'
import './styles/app.css'
import { App } from './app'
import { db } from './db/db'
import { createSyncEngine } from './sync/sync-engine'
import { cleanupDocuments } from './data/document-cleanup'
import { startPtiScheduler } from './data/pti-scheduler'
import { initPWA } from './pwa'

initPWA()
createSyncEngine(db).start()
startPtiScheduler(db)

// The cleanup runs once the app is idle, after sync has started. Its failure never reaches the UI.
const runWhenIdle = (task: () => void) => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(task)
  else globalThis.setTimeout(task, 0)
}
runWhenIdle(() => {
  cleanupDocuments(db, Date.now()).catch(() => undefined)
})

render(<App />, document.getElementById('app')!)
