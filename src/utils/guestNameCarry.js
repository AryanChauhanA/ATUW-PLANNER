import { toSettings } from './dataModel.js'

// A name is offered only after an explicit guest Google-sign-in action. It is
// never inferred from shared guest storage during ordinary account restoration.
export function createGuestNameCarry(engine, session, { now = Date.now, ttlMs = 600000, uuid = () => crypto.randomUUID() } = {}) {
  const key = 'atuw:guest-name-intent'
  const listeners = new Set()
  let snapshot = null, unsubscribe
  const read = () => { try { return JSON.parse(session.getItem(key) || 'null') } catch { return null } }
  const clear = () => { try { session.removeItem(key) } catch { /* No data collection is changed. */ } }
  const publish = offer => {
    if (JSON.stringify(snapshot) === JSON.stringify(offer)) return
    snapshot = offer
    listeners.forEach(listener => listener())
  }
  function refreshOffer() {
    const id = engine.getOwner(), intent = read()
    if (!intent || typeof intent.name !== 'string' || !intent.name.trim() || !Number.isFinite(intent.created) || intent.created > now() || now() - intent.created > ttlMs || intent.guestEpoch !== engine.getEpoch(null)) { clear(); publish(null); return }
    if (id === undefined) { publish(null); return }
    if (!id) { if (intent.ownerId) clear(); publish(null); return }
    if (intent.ownerId && intent.ownerId !== id) { clear(); publish(null); return }
    if (!intent.ownerId) {
      intent.ownerId = id
      intent.epoch = engine.getEpoch(id)
      try { session.setItem(key, JSON.stringify(intent)) } catch { clear(); publish(null); return }
    }
    const status = engine.status(id)
    if (status.reset || intent.epoch !== engine.getEpoch(id)) { clear(); publish(null); return }
    if (!status.initialized || status.readOnly) { publish(null); return }
    const settings = toSettings(engine.read('settings', id))
    if (settings.displayName?.trim() || settings.carriedGuestName?.trim()) { clear(); publish(null); return }
    publish({ ownerId: id, auth: engine.getAuthVersion(), epoch: intent.epoch, nonce: intent.nonce, name: intent.name, destination: engine.getAccountEmail() || id })
  }
  function refresh() { try { refreshOffer() } catch { publish(null) } }
  function check(offer) {
    if (!offer || JSON.stringify(offer) !== JSON.stringify(snapshot)) throw new Error('Name confirmation changed. Cancel and try again.')
    engine.assertOwner(offer.ownerId, offer)
    const intent = read()
    if (!intent || intent.nonce !== offer.nonce || now() - intent.created > ttlMs || intent.ownerId !== offer.ownerId || intent.name !== offer.name || intent.guestEpoch !== engine.getEpoch(null)) throw new Error('Name confirmation changed. Cancel and try again.')
  }
  return {
    prepare() {
      clear()
      if (engine.getOwner() !== null) return
      const name = toSettings(engine.read('settings', null)).displayName?.trim()
      if (!name) return
      const nonce = uuid()
      session.setItem(key, JSON.stringify({ name, nonce, guestEpoch: engine.getEpoch(null), created: now() }))
      return nonce
    },
    cancel(nonce) { if (nonce && read()?.nonce !== nonce) return; clear(); publish(null) },
    accept(offer) {
      check(offer)
      engine.change('settings', offer.ownerId, { id: 'carriedGuestName', value: offer.name })
      clear(); publish(null)
      void engine.sync('settings', offer.ownerId)
    },
    dismiss(offer) { try { check(offer) } catch { return false } clear(); publish(null); return true },
    start() { unsubscribe = engine.subscribe(refresh); refresh() },
    dispose() { unsubscribe?.(); listeners.clear() },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => snapshot,
  }
}
