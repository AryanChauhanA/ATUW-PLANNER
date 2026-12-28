import { supabase } from '../lib/supabase'
import { createDataEngine } from './dataEngine.js'
import { createWriterLease } from './writerLease.js'
import { createGuestImportPrompt } from './guestImportPrompt.js'

let handoffChannel
try {
  if (window.isSecureContext && typeof BroadcastChannel === 'function') handoffChannel = new BroadcastChannel('atuw-workspace-handoff')
} catch { /* Automatic lock handoff remains available when messaging is blocked. */ }
const writer = createWriterLease(navigator.locks, () => {
  dataEngine.notifyExternal()
  if (writer.isWritable(dataEngine.getOwner())) refresh()
}, {
  secure: window.isSecureContext,
  channel: handoffChannel,
  intent: {
    get: scope => JSON.parse(localStorage.getItem('atuw:handoff:' + scope) || 'null'),
    set: (scope, transfer) => localStorage.setItem('atuw:handoff:' + scope, JSON.stringify(transfer)),
    remove(scope, id) { if (JSON.parse(localStorage.getItem('atuw:handoff:' + scope) || 'null')?.id === id) localStorage.removeItem('atuw:handoff:' + scope) },
  },
  beforeYield: id => dataEngine.settleWorkspace(id),
  reload: id => dataEngine.settleWorkspace(id),
})
export const dataEngine = createDataEngine({
  client: supabase, storage: localStorage, locks: navigator.locks, writeAccess: writer.isWritable,
  writeError: id => {
    const reason = writer.status(id).reason
    if (reason === 'insecure') return 'Editing is read-only over insecure HTTP. Use HTTPS or localhost for development.'
    if (reason === 'unsupported') return 'Editing is read-only because this browser does not support Web Locks.'
    return 'This workspace is read-only in this tab. Use Make this tab editable to request a safe handoff; pending work must settle first.'
  },
})
export const workspaceAccess = {
  status: id => writer.status(id),
  requestHandoff(id, auth, epoch) {
    if (dataEngine.getOwner() !== id || dataEngine.getAuthVersion() !== auth || dataEngine.getEpoch(id) !== epoch) return Promise.resolve({ ok: false, error: 'Workspace changed. Try again.' })
    return writer.requestHandoff(id)
  },
}
export const guestImportPrompt = createGuestImportPrompt(dataEngine, sessionStorage)
const activate = session => {
  const id = session?.user?.id || null
  dataEngine.setOwner(id, session?.user)
  writer.activate(id)
}

// Invalidate ownership synchronously. Never await Supabase inside its auth callback.
let sawAuth = false
const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
  sawAuth = true
  activate(session)
})
supabase.auth.getSession().then(({ data, error }) => {
  if (!sawAuth && !error) activate(data.session)
}).catch(error => console.error('Session could not be loaded:', error))

try { dataEngine.preserveLegacy() } catch (error) { console.error('Legacy backup failed; originals retained:', error) }

const refresh = () => {
  const id = dataEngine.getOwner()
  writer.activate(id)
  if (!id || !writer.isWritable(id) || dataEngine.status(id).reset) return
  void dataEngine.initializeAccount(id)
}
window.addEventListener('online', refresh)
window.addEventListener('focus', refresh)
const externalChange = event => {
  if (event.key?.startsWith('atuw:v2:')) dataEngine.notifyExternal()
}
window.addEventListener('storage', externalChange)
// Retry batches are bounded; no endlessly growing retry queue.
const interval = setInterval(refresh, 30000)
guestImportPrompt.start()
if (import.meta.hot) import.meta.hot.dispose(() => {
  subscription.unsubscribe()
  guestImportPrompt.dispose()
  writer.dispose()
  clearInterval(interval)
  window.removeEventListener('online', refresh)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('storage', externalChange)
})
