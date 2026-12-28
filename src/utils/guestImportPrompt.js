// Kept outside React so auth transitions, delayed initialization and repeated mounts
// share one prompt state machine. All dependencies can be replaced by isolated tests.
export function createGuestImportPrompt(engine, sessionStorage) {
  let view = null
  let busy = false
  let disposed = false
  const listeners = new Set()
  const memory = new Map()
  const emit = () => listeners.forEach(listener => listener())
  const shownKey = id => `atuw:guest-import-shown:${id}`
  function shown(id) {
    if (!memory.has(id)) {
      let tokens = []
      try { tokens = JSON.parse(sessionStorage?.getItem(shownKey(id)) || '[]') } catch { /* Tab memory still prevents repeated prompts. */ }
      memory.set(id, new Set(Array.isArray(tokens) ? tokens : []))
    }
    return memory.get(id)
  }
  function markShown(offer) {
    const tokens = shown(offer.ownerId)
    offer.tokens.forEach(token => tokens.add(token))
    try { sessionStorage?.setItem(shownKey(offer.ownerId), JSON.stringify([...tokens])) } catch { /* Storage may be disabled; retain the in-memory session guard. */ }
  }
  function valid(offer) {
    try { engine.assertOwner(offer.ownerId, offer); return true } catch { return false }
  }
  function reconcile() {
    if (disposed) return
    if (view && !valid(view.offer)) { view = null; emit() }
    if (busy) return
    const id = engine.getOwner()
    if (!id) return
    const status = engine.status(id)
    if (status.readOnly || status.reset) return
    try {
      const offer = engine.guestImportOffer(id)
      if (view) {
        if (!offer) { view = null; emit() }
        else if (view.offer.version !== offer.version || view.offer.destination !== offer.destination) {
          markShown(offer)
          view = { ...view, offer }
          emit()
        }
        return
      }
      if (!status.initialized || !offer?.hasNewData || offer.tokens.every(token => shown(id).has(token))) return
      markShown(offer)
      view = { offer, mode: 'automatic', busy: false, error: null }
      emit()
    } catch { /* Malformed guest data stays in recovery storage; never auto-import it. */ }
  }
  const unsubscribe = engine.subscribe(reconcile)
  const act = (offer, action) => {
    if (busy || view?.offer !== offer) return false
    busy = true
    view = { ...view, busy: true, error: null }
    emit()
    try {
      engine.assertGuestOffer(offer)
      const result = action()
      view = null
      return result
    } catch (error) {
      if (view && valid(offer)) view = { ...view, error: error.message || String(error), busy: false }
      return false
    } finally {
      busy = false
      reconcile()
      emit()
    }
  }
  return {
    start: reconcile,
    getSnapshot: () => view,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    openManual() {
      const id = engine.getOwner()
      if (!id) throw new Error('Sign in before importing guest data.')
      const offer = engine.guestImportOffer(id)
      if (!offer) return false
      engine.assertGuestOffer(offer)
      markShown(offer)
      view = { offer, mode: 'manual', busy: false, error: null }
      emit()
      return true
    },
    dismiss: offer => act(offer, () => { engine.dismissGuestOffer(offer); return true }),
    importGuest: offer => act(offer, () => {
      const result = engine.importData(offer.ownerId, 'guest', offer)
      void engine.sync('tasks', offer.ownerId)
      void engine.sync('notes', offer.ownerId)
      return result
    }),
    dispose() { disposed = true; unsubscribe(); listeners.clear() },
  }
}
