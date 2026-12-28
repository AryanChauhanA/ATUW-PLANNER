import { supabase } from '../lib/supabase'
import { createDataEngine } from './dataEngine.js'
import { createWriterLease } from './writerLease.js'
import { createGuestImportPrompt } from './guestImportPrompt.js'
import { createReloadReturn } from './reloadReturn.js'
import { createGuestNameCarry } from './guestNameCarry.js'
import { createNavigationLifecycle } from './navigationLifecycle.js'

const reloadReturn = createReloadReturn({ locks: navigator.locks, storage: localStorage, session: sessionStorage,
  getEpoch: id => dataEngine.getEpoch(id) })

let handoffChannel
try {
  if (window.isSecureContext && typeof BroadcastChannel === 'function') handoffChannel = new BroadcastChannel('atuw-workspace-handoff')
} catch { /* Automatic lock handoff remains available when messaging is blocked. */ }
const writer = createWriterLease(navigator.locks, () => {
  dataEngine.notifyExternal()
  if (writer.isWritable(dataEngine.getOwner())) { reloadReturn.complete(dataEngine.getOwner()); refresh() }
}, {
  start: reloadReturn.ready,
  secure: window.isSecureContext,
  channel: handoffChannel,
  intent: {
    get: scope => JSON.parse(localStorage.getItem('atuw:handoff:' + scope) || 'null'),
    set: (scope, transfer) => localStorage.setItem('atuw:handoff:' + scope, JSON.stringify(transfer)),
    remove(scope, id) { if (JSON.parse(localStorage.getItem('atuw:handoff:' + scope) || 'null')?.id === id) localStorage.removeItem('atuw:handoff:' + scope) },
  },
  beforeYield: id => dataEngine.settleWorkspace(id),
  reload: async id => { await reloadReturn.wait(id); await dataEngine.settleWorkspace(id) },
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
    reloadReturn.cancel(id, true) // An explicit user handoff supersedes navigation priority.
    return writer.requestHandoff(id)
  },
}
export const guestImportPrompt = createGuestImportPrompt(dataEngine, sessionStorage)
export const guestNameCarry = createGuestNameCarry(dataEngine, sessionStorage)
export async function signInWithGoogle() {
  let nameIntent
  try { nameIntent = guestNameCarry.prepare() } catch { guestNameCarry.cancel() }
  try {
    const result = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
    if (result.error && nameIntent) guestNameCarry.cancel(nameIntent)
    return result
  } catch (error) { if (nameIntent) guestNameCarry.cancel(nameIntent); throw error }
}
const activate = (session, deferReturn = false) => {
  if (navigationLifecycle.paused()) { navigationLifecycle.authChanged(); return }
  const id = session?.user?.id || null
  const previous = dataEngine.getOwner()
  if (previous !== undefined && previous !== id) reloadReturn.abandon()
  dataEngine.setOwner(id, session?.user)
  writer.activate(id)
  if (!deferReturn) void reloadReturn.claim(id, () => writer.requestHandoff(id))
}
export const navigationLifecycle = createNavigationLifecycle({ engine: dataEngine, writer, returns: reloadReturn,
  getSession: () => supabase.auth.getSession(), activate })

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
window.addEventListener('pagehide', navigationLifecycle.depart)
window.addEventListener('pageshow', navigationLifecycle.restore)
const externalChange = event => {
  if (event.key?.startsWith('atuw:v2:')) dataEngine.notifyExternal()
}
window.addEventListener('storage', externalChange)
// Retry batches are bounded; no endlessly growing retry queue.
const interval = setInterval(refresh, 30000)
guestImportPrompt.start()
guestNameCarry.start()
if (import.meta.hot) import.meta.hot.dispose(() => {
  subscription.unsubscribe()
  guestImportPrompt.dispose()
  guestNameCarry.dispose()
  writer.dispose()
  reloadReturn.dispose()
  clearInterval(interval)
  window.removeEventListener('online', refresh)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('pagehide', navigationLifecycle.depart)
  window.removeEventListener('pageshow', navigationLifecycle.restore)
  window.removeEventListener('storage', externalChange)
})
