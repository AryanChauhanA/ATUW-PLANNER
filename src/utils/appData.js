import { supabase } from '../lib/supabase'
import { createDataEngine } from './dataEngine.js'
import { createWriterLease } from './writerLease.js'

const writer = createWriterLease(navigator.locks, () => {
  dataEngine.notifyExternal()
  if (writer.isWritable(dataEngine.getOwner())) refresh()
})
export const dataEngine = createDataEngine({ client: supabase, storage: localStorage, locks: navigator.locks, writeAccess: writer.isWritable })
const activate = id => { dataEngine.setOwner(id); writer.activate(id) }

// Invalidate ownership synchronously. Never await Supabase inside its auth callback.
let sawAuth = false
const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
  sawAuth = true
  activate(session?.user?.id || null)
})
supabase.auth.getSession().then(({ data, error }) => {
  if (!sawAuth && !error) activate(data.session?.user?.id || null)
}).catch(error => console.error('Session could not be loaded:', error))

try { dataEngine.preserveLegacy() } catch (error) { console.error('Legacy backup failed; originals retained:', error) }

const refresh = () => {
  const id = dataEngine.getOwner()
  writer.activate(id)
  if (!id || !writer.isWritable(id) || dataEngine.status(id).reset) return
  for (const name of ['tasks', 'notes', 'settings', 'completions', 'snapshots']) void dataEngine.refresh(name, id)
}
window.addEventListener('online', refresh)
window.addEventListener('focus', refresh)
const externalChange = event => {
  if (event.key?.startsWith('atuw:v2:')) dataEngine.notifyExternal()
}
window.addEventListener('storage', externalChange)
// Retry batches are bounded; no endlessly growing retry queue.
const interval = setInterval(refresh, 30000)
if (import.meta.hot) import.meta.hot.dispose(() => {
  subscription.unsubscribe()
  writer.dispose()
  clearInterval(interval)
  window.removeEventListener('online', refresh)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('storage', externalChange)
})
