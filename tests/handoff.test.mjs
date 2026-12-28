import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWriterLease } from '../src/utils/writerLease.js'
import { harness, deferred, note } from './dataHarness.mjs'
import { createDataEngine } from '../src/utils/dataEngine.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
function coordination() {
  const lanes = new Map(), channels = new Set()
  const intents = new Map()
  const intent = { get: scope => intents.get(scope), set: (scope, value) => intents.set(scope, value), remove: (scope, id) => { if (intents.get(scope)?.id === id) intents.delete(scope) } }
  const locks = {
    request(name, options, callback) {
      if (typeof options === 'function') { callback = options; options = {} }
      let lane = lanes.get(name)
      if (!lane) { lane = { held: false, queue: [] }; lanes.set(name, lane) }
      if (options.ifAvailable && (lane.held || lane.queue.length)) return Promise.resolve(callback(null))
      return new Promise((resolve, reject) => {
        const entry = { callback, resolve, reject, signal: options.signal }
        const drain = () => {
          if (lane.held) return
          const next = lane.queue.shift()
          if (!next) return
          lane.held = true
          Promise.resolve().then(() => next.callback({ name })).then(next.resolve, next.reject).finally(() => { lane.held = false; drain() })
        }
        const abort = () => {
          const index = lane.queue.indexOf(entry)
          if (index < 0) return
          lane.queue.splice(index, 1)
          reject(new DOMException('Aborted', 'AbortError'))
          drain()
        }
        options.signal?.addEventListener('abort', abort, { once: true })
        if (options.signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
        lane.queue.push(entry)
        drain()
      })
    },
  }
  function channel() {
    const listeners = new Set()
    const result = {
      postMessage(data) { for (const peer of channels) if (peer !== result) queueMicrotask(() => peer.deliver(structuredClone(data))) },
      deliver(data) { listeners.forEach(listener => listener({ data })) },
      addEventListener(_name, listener) { listeners.add(listener) },
      removeEventListener(_name, listener) { listeners.delete(listener) },
      close() { channels.delete(result) },
    }
    channels.add(result)
    return result
  }
  const leases = []
  const lease = options => {
    const value = createWriterLease(locks, () => {}, { channel: channel(), intent, timeoutMs: 150, ...options })
    leases.push(value)
    value.activate(null)
    return value
  }
  return { locks, lease, cleanup: () => leases.forEach(value => value.dispose()) }
}

test('voluntary handoff freezes the writer, loads fresh state while gated, and keeps both tabs open', async t => {
  const c = coordination(); t.after(c.cleanup)
  let writer, reader, loaded = false
  writer = c.lease({ beforeYield: async () => assert.equal(writer.isWritable(null), false) })
  await tick()
  reader = c.lease({ reload: async () => { assert.equal(reader.isWritable(null), false); loaded = true } })
  await tick()
  assert.equal(writer.isWritable(null), true)
  assert.equal((await reader.requestHandoff(null)).ok, true)
  assert.equal(loaded, true)
  assert.equal(writer.isWritable(null), false)
  assert.equal(reader.isWritable(null), true)
})

test('handoff waits for queued work; offline outboxes remain durable and no second writer is enabled early', async t => {
  const c = coordination(); t.after(c.cleanup)
  const gate = deferred()
  let engine, writer
  writer = c.lease({ beforeYield: () => engine.settleWorkspace(null) })
  await tick()
  const h = harness({ locks: c.locks, writeAccess: writer.isWritable })
  engine = h.engine; h.switchTo(null)
  engine.change('notes', null, note())
  const before = h.storage.getItem('atuw:v2:guest:notes')
  const work = c.locks.request('atuw-data:guest', () => gate.promise)
  const reader = c.lease({ reload: () => h.restart().settleWorkspace(null) })
  const transfer = reader.requestHandoff(null)
  await tick()
  assert.equal(writer.isWritable(null), false)
  assert.equal(reader.isWritable(null), false)
  assert.throws(() => engine.change('notes', null, note('blocked')), /read-only/)
  assert.equal(h.storage.getItem('atuw:v2:guest:notes'), before)
  gate.resolve(); await work
  assert.equal((await transfer).ok, true)
  assert.equal(h.storage.getItem('atuw:v2:guest:notes'), before)
})

test('an unresponsive writer is never bypassed; timeout leaves its native ownership intact', async t => {
  const c = coordination(); t.after(c.cleanup)
  const writer = c.lease({ channel: undefined })
  await tick()
  const reader = c.lease({ timeoutMs: 40 })
  const result = await reader.requestHandoff(null)
  assert.equal(result.ok, false)
  assert.match(result.error, /unresponsive/)
  assert.equal(writer.isWritable(null), true)
  assert.equal(reader.isWritable(null), false)
  writer.dispose(); await tick()
  assert.equal(reader.isWritable(null), true)
})

test('simultaneous requests elect one target and never create two writable tabs', async t => {
  const c = coordination(); t.after(c.cleanup)
  const gate = deferred()
  const writer = c.lease({ beforeYield: () => gate.promise })
  await tick()
  const one = c.lease(), two = c.lease()
  const first = one.requestHandoff(null), second = two.requestHandoff(null)
  await tick()
  assert.equal(writer.isWritable(null), false)
  assert.equal(one.isWritable(null), false)
  assert.equal(two.isWritable(null), false)
  gate.resolve()
  const results = await Promise.all([first, second])
  assert.equal(results.filter(result => result.ok).length, 1)
  assert.equal([writer, one, two].filter(lease => lease.isWritable(null)).length, 1)
})

test('failed queue validation does not release the writer lock or enable the requester', async t => {
  const c = coordination(); t.after(c.cleanup)
  const writer = c.lease({ beforeYield: async () => { throw new Error('unreadable cache') } })
  await tick()
  const reader = c.lease()
  assert.equal((await reader.requestHandoff(null)).ok, false)
  assert.equal(reader.isWritable(null), false)
  assert.equal(writer.status(null).reason, 'error')
})

test('reload failure keeps editing disabled instead of acknowledging a successful handoff', async t => {
  const c = coordination(); t.after(c.cleanup)
  const writer = c.lease()
  await tick()
  const reader = c.lease({ reload: async () => { throw new Error('bad storage') } })
  assert.equal((await reader.requestHandoff(null)).ok, false)
  assert.equal(reader.isWritable(null), false)
  assert.equal(reader.status(null).reason, 'error')
  writer.dispose()
})

test('insecure HTTP and missing Web Locks are distinct from another tab holding the lock', () => {
  const c = coordination()
  const insecure = c.lease({ secure: false }), unsupported = createWriterLease(undefined)
  unsupported.activate(null)
  assert.equal(insecure.status(null).reason, 'insecure')
  assert.equal(insecure.status(null).canRequest, false)
  assert.equal(unsupported.status(null).reason, 'unsupported')
  assert.equal(unsupported.isWritable(null), false)
  c.cleanup(); unsupported.dispose()
})

test('a real in-flight mocked upload settles before handoff and retains its unacknowledged outbox', async t => {
  const c = coordination(); t.after(c.cleanup)
  let engine
  const writer = c.lease({ beforeYield: id => engine.settleWorkspace(id) })
  writer.activate('A')
  await tick()
  const h = harness({ locks: c.locks, writeAccess: writer.isWritable })
  engine = h.engine
  engine.change('notes', 'A', note())
  const gate = h.pause('upsert', 'neural_notes')
  const upload = engine.sync('notes', 'A')
  await gate.entered
  let nextEngine
  const reader = c.lease({ reload: id => nextEngine.settleWorkspace(id) })
  reader.activate('A')
  nextEngine = createDataEngine({ client: h.client, storage: h.storage, locks: c.locks, writeAccess: reader.isWritable })
  nextEngine.setOwner('A')
  const request = reader.requestHandoff('A')
  await tick()
  assert.equal(writer.isWritable('A'), false)
  assert.equal(reader.isWritable('A'), false)
  gate.release()
  assert.equal((await upload).ok, false)
  assert.equal((await request).ok, true)
  assert.ok(JSON.parse(h.storage.getItem('atuw:v2:user:A:notes')).pending.n1)
  assert.equal((await nextEngine.sync('notes', 'A')).ok, true)
  assert.deepEqual(Object.keys(JSON.parse(h.storage.getItem('atuw:v2:user:A:notes')).pending), [])
  assert.equal(h.table('neural_notes').get('n1').content, 'local')
})

test('changing the requesting workspace cancels consent and lets the original writer resume safely', async t => {
  const c = coordination(); t.after(c.cleanup)
  const gate = deferred()
  const writer = c.lease({ beforeYield: () => gate.promise })
  await tick()
  const reader = c.lease()
  const transfer = reader.requestHandoff(null)
  await tick()
  assert.equal(writer.isWritable(null), false)
  reader.activate('other-workspace')
  assert.equal((await transfer).ok, false)
  gate.resolve()
  await tick()
  assert.equal(writer.isWritable(null), true)
  assert.equal(reader.isWritable(null), false)
})

test('messaging failure is bounded and cannot leave an editing request stuck or bypass the writer', async t => {
  const c = coordination(); t.after(c.cleanup)
  const writer = c.lease()
  await tick()
  const reader = c.lease({ channel: { addEventListener() {}, removeEventListener() {}, close() {}, postMessage() { throw new Error('blocked') } } })
  const result = await reader.requestHandoff(null)
  assert.equal(result.ok, false)
  assert.match(result.error, /could not be contacted/)
  assert.equal(reader.status(null).requesting, false)
  assert.equal(writer.isWritable(null), true)
})
