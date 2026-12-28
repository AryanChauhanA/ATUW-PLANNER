import { supabase } from '../lib/supabase'
import { createDataEngine } from './dataEngine.js'
import { createWriterLease } from './writerLease.js'
import { createGuestImportPrompt } from './guestImportPrompt.js'

const writer = createWriterLease(navigator.locks, () => {
  dataEngine.notifyExternal()
  if (writer.isWritable(dataEngine.getOwner())) refresh()
})
export const dataEngine = createDataEngine({ client: supabase, storage: localStorage, locks: navigator.locks, writeAccess: writer.isWritable })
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
