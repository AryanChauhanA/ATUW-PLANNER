import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWriterLease } from '../src/utils/writerLease.js'
import { createDataEngine } from '../src/utils/dataEngine.js'
import { harness, note } from './dataHarness.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))

function lockManager() {
  const busy = new Map()
  return {
    request(name, options, callback) {
      if (typeof options === 'function') { callback = options; options = {} }
      if (options.ifAvailable && busy.has(name)) return Promise.resolve(callback(null))
      const preceding = busy.get(name) || Promise.resolve()
      const result = preceding.catch(() => {}).then(() => callback({ name }))
      busy.set(name, result)
      result.finally(() => { if (busy.get(name) === result) busy.delete(name) }).catch(() => {})
      return result
    },
  }
}

test('one writable tab per account; another account is independent and a closed writer is replaced automatically', async () => {
  const locks = lockManager()
  const first = createWriterLease(locks), second = createWriterLease(locks), other = createWriterLease(locks)
  first.activate('A')
  second.activate('A')
  other.activate('B')
  await tick()
  assert.equal(first.isWritable('A'), true)
  assert.equal(second.isWritable('A'), false)
  assert.equal(other.isWritable('B'), true)
  first.dispose()
  await tick()
  assert.equal(second.isWritable('A'), true)
  second.dispose()
  other.dispose()
})

test('a queued reader switching workspaces cannot take over its former workspace after the writer closes', async () => {
  const locks = lockManager()
  const writer = createWriterLease(locks), reader = createWriterLease(locks)
  writer.activate('A')
  reader.activate('A')
  await tick()
  assert.equal(reader.isWritable('A'), false)
  reader.activate('B')
  await tick()
  assert.equal(reader.isWritable('B'), true)
  writer.dispose()
  await tick()
  assert.equal(reader.isWritable('A'), false)
  assert.equal(reader.isWritable('B'), true)
  reader.dispose()
})

test('secondary tab cannot mutate, sync or reset another tab workspace or overwrite its scoped migration', async () => {
  const locks = lockManager()
  const first = createWriterLease(locks), second = createWriterLease(locks)
  first.activate('A')
  second.activate('A')
  await tick()
  const h = harness({ locks, writeAccess: first.isWritable })
  h.engine.change('notes', 'A', note())
  const reader = createDataEngine({ client: h.client, storage: h.storage, locks, writeAccess: second.isWritable })
  reader.setOwner('A')
  const before = new Map(h.state.storage)
  assert.equal(reader.read('notes', 'A').length, 1)
  assert.throws(() => reader.change('notes', 'A', note('other')), /read-only/)
  assert.equal((await reader.refresh('notes', 'A')).ok, false)
  await assert.rejects(reader.reset('A'), /writable tab/)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.state.calls.length, 0)
  first.dispose()
  second.dispose()
})

test('a late lock grant after account switching never enables the previous workspace', async () => {
  const locks = lockManager()
  const lease = createWriterLease(locks)
  lease.activate('A')
  lease.activate('B')
  await tick()
  assert.equal(lease.isWritable('A'), false)
  assert.equal(lease.isWritable('B'), true)
  lease.dispose()
})

test('missing Web Locks fails closed rather than enabling unsafe multiple writers', () => {
  const lease = createWriterLease(undefined)
  lease.activate('A')
  assert.equal(lease.isWritable('A'), false)
})

test('a replacement writer reset waits for the previous tab upload and prevents resurrection', async () => {
  const locks = lockManager()
  const first = createWriterLease(locks), second = createWriterLease(locks)
  first.activate('A')
  await tick()
  const h = harness({ locks, writeAccess: first.isWritable })
  h.engine.change('notes', 'A', note())
  const gate = h.pause('upsert', 'neural_notes')
  const upload = h.engine.sync('notes', 'A')
  await gate.entered
  first.dispose()
  await tick()
  second.activate('A')
  await tick()
  const replacement = createDataEngine({ client: h.client, storage: h.storage, locks, writeAccess: second.isWritable })
  replacement.setOwner('A')
  const reset = replacement.reset('A')
  gate.release()
  await Promise.all([upload, reset])
  assert.deepEqual(replacement.read('notes', 'A'), [])
  assert.equal(h.table('neural_notes').size, 0)
  second.dispose()
})
