// A navigation ticket requests a cooperative return, never authority to write.
// Only the native workspace Web Lock can open the edit gate.
export function createReloadReturn({ locks, storage, session, getEpoch, now = Date.now,
  uuid = () => crypto.randomUUID(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  graceMs = 1500, ttlMs = 300000 }) {
  const identityKey = 'atuw:tab-identity', ticketKey = 'atuw:return-ticket'
  const key = id => 'atuw:resume:' + (id === null ? 'guest' : `user:${id}`)
  let tabId, initialTicket, releaseIdentity, disposed = false, enabled = true
  let away = false
  const attempted = new Set()
  const waits = new Set()
  const read = (source, name) => { try { return JSON.parse(source.getItem(name) || 'null') } catch { return null } }
  const valid = (record, id) => record && record.ownerId === id && record.epoch === getEpoch(id) &&
    typeof record.nonce === 'string' && typeof record.tabId === 'string' &&
    record.created <= now() && record.expires > now() && record.expires - record.created === ttlMs
  const recordFor = id => { try { const record = read(storage, key(id)); return valid(record, id) ? record : null } catch { return null } }
  const matches = record => initialTicket && record && initialTicket.nonce === record.nonce && initialTicket.ownerId === record.ownerId && record.tabId === tabId

  const holdIdentity = id => new Promise(resolve => {
    // Native Web Locks forbid combining ifAvailable with an AbortSignal.
    // This probe never waits in a queue; a departing callback returns immediately.
    void locks.request('atuw-tab:' + id, { ifAvailable: true }, lock => {
      if (!lock || disposed || away) { resolve(false); return }
      const held = new Promise(done => { releaseIdentity = done })
      resolve(true)
      return held
    }).catch(() => resolve(false))
  })
  const ready = (async () => {
    try {
      if (!locks?.request) { enabled = false; return }
      tabId = session.getItem(identityKey) || uuid()
      initialTicket = read(session, ticketKey)
      session.setItem(identityKey, tabId)
      if (!await holdIdentity(tabId)) {
        if (away || disposed) return
        // Duplicating a browser tab can clone sessionStorage. A live original
        // keeps its identity lock; the duplicate gets no inherited return right.
        tabId = uuid()
        initialTicket = null
        session.removeItem(ticketKey)
        session.setItem(identityKey, tabId)
        if (!await holdIdentity(tabId)) enabled = false
      }
    } catch { enabled = false }
  })()

  function cancel(id, explicit = false) {
    try {
      const saved = read(storage, key(id))
      if (saved && (explicit || (saved.tabId === tabId && saved.nonce === read(session, ticketKey)?.nonce))) storage.removeItem(key(id))
      if (read(session, ticketKey)?.ownerId === id) session.removeItem(ticketKey)
      if (initialTicket?.ownerId === id) initialTicket = null
    } catch { /* A failed cleanup cannot grant editing or bypass the native lock. */ }
  }
  return {
    ready,
    reserve(id) {
      if (!enabled || disposed || !releaseIdentity || id === undefined) return false
      try {
        const created = now()
        const record = { ownerId: id, tabId, nonce: uuid(), epoch: getEpoch(id), created, expires: created + ttlMs }
        storage.setItem(key(id), JSON.stringify(record))
        session.setItem(ticketKey, JSON.stringify(record))
        // Do not make this document eligible. Focus/token refresh in this same
        // document must never turn a departure ticket into a takeover request.
        return true
      } catch { cancel(id); return false }
    },
    async wait(id) {
      await ready
      if (!enabled || disposed || away) return
      const record = recordFor(id)
      if (record && !matches(record)) {
        let cancel
        try { await Promise.race([sleep(Math.min(graceMs, record.expires - now())), new Promise(resolve => { cancel = resolve; waits.add(cancel) })]) }
        finally { waits.delete(cancel) }
      }
    },
    async claim(id, request) {
      await ready
      if (!enabled || disposed || away || id === undefined) return false
      const record = recordFor(id)
      if (!matches(record) || attempted.has(record.nonce)) return false
      attempted.add(record.nonce)
      try { return (await request()).ok } catch { return false }
    },
    complete(id) {
      if (matches(recordFor(id))) cancel(id)
    },
    leave() { away = true; waits.forEach(resolve => resolve()); releaseIdentity?.(); releaseIdentity = null },
    async fromPageCache() {
      away = false
      await ready
      if (!enabled || disposed || away) return
      try {
        if (!releaseIdentity && !await holdIdentity(tabId)) {
          if (away || disposed) return
          initialTicket = null
          session.removeItem(ticketKey)
          tabId = uuid(); session.setItem(identityKey, tabId)
          if (!await holdIdentity(tabId)) { enabled = false; return }
        }
        if (!away && !disposed) initialTicket = read(session, ticketKey)
      } catch { enabled = false; initialTicket = null }
    },
    abandon() { const ticket = read(session, ticketKey); if (ticket) cancel(ticket.ownerId); initialTicket = null },
    cancel,
    dispose() { disposed = true; waits.forEach(resolve => resolve()); releaseIdentity?.() },
  }
}
