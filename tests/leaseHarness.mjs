export const tick = () => new Promise(resolve => setImmediate(resolve))
export const memory = initial => {
  const map = new Map(initial)
  return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }
}
export function coordination() {
  const lanes = new Map(), peers = new Set(), intents = new Map()
  const locks = {
    request(name, options, callback) {
      if (typeof options === 'function') { callback = options; options = {} }
      if (options.ifAvailable && options.signal) throw new DOMException('signal and ifAvailable cannot be combined', 'NotSupportedError')
      if (!lanes.has(name)) lanes.set(name, { held: false, queue: [] })
      const lane = lanes.get(name)
      if (options.ifAvailable && (lane.held || lane.queue.length)) return Promise.resolve(callback(null))
      return new Promise((resolve, reject) => {
        const entry = { callback, resolve, reject }
        const drain = () => {
          if (lane.held || !lane.queue.length) return
          const next = lane.queue.shift()
          lane.held = true
          Promise.resolve().then(() => next.callback({ name })).then(next.resolve, next.reject).finally(() => { lane.held = false; drain() })
        }
        const abort = () => { const index = lane.queue.indexOf(entry); if (index >= 0) { lane.queue.splice(index, 1); reject(new DOMException('Aborted', 'AbortError')); drain() } }
        if (options.signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
        options.signal?.addEventListener('abort', abort, { once: true })
        lane.queue.push(entry)
        drain()
      })
    },
    query: async () => ({ held: [...lanes].filter(([, lane]) => lane.held).map(([name]) => ({ name, clientId: 'isolated-client' })) }),
  }
  const channel = () => {
    const listeners = new Set()
    const peer = {
      postMessage(message) { for (const other of peers) if (other !== peer) queueMicrotask(() => other.deliver(structuredClone(message))) },
      deliver: message => listeners.forEach(listener => listener({ data: message })),
      addEventListener: (_event, listener) => listeners.add(listener),
      removeEventListener: (_event, listener) => listeners.delete(listener),
      close: () => peers.delete(peer),
    }
    peers.add(peer)
    return peer
  }
  return { locks, channel, intent: { get: id => intents.get(id), set: (id, value) => intents.set(id, value), remove: (id, nonce) => { if (intents.get(id)?.id === nonce) intents.delete(id) } } }
}
