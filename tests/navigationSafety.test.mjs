import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness, note, task, deferred } from './dataHarness.mjs'
import { captureConfirmationScope, assertConfirmationScope } from '../src/utils/confirmationScope.js'
import { createNavigationLifecycle } from '../src/utils/navigationLifecycle.js'
import { coordination, tick } from './leaseHarness.mjs'

test('navigation aborts a pending upload without acknowledging or losing its durable outbox', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note('pending', 'Durable edit'))
  const paused = h.pause('upsert', 'neural_notes')
  const upload = h.engine.sync('notes', 'A')
  await paused.entered
  const before = new Map(h.state.storage)
  const scope = captureConfirmationScope(h.engine, 'A')
  h.engine.suspendNavigation()
  assert.equal((await upload).ok, false)
  assert.deepEqual(h.state.storage, before)
  assert.throws(()=>h.engine.change('notes', 'A', note('blocked')), /paused/)
  assert.throws(()=>assertConfirmationScope(h.engine, scope), /Workspace changed/)
  await assert.rejects(h.engine.reset('A'), /paused/)
  assert.deepEqual(h.state.storage, before)
  paused.release()
  h.engine.resumeNavigation()
  assert.equal((await h.engine.sync('notes', 'A')).ok, true)
  assert.equal(h.engine.read('notes', 'A')[0].content, 'Durable edit')
})

test('queued work cannot run after navigation; no pending edit or tombstone is discarded', async () => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  h.engine.change('notes', 'A', note())
  h.engine.save('notes', 'A', [], [], ['n1'])
  const paused = h.pause('upsert', 'tasks')
  const first = h.engine.sync('tasks', 'A')
  await paused.entered
  const second = h.engine.sync('notes', 'A')
  const before = new Map(h.state.storage)
  h.engine.suspendNavigation()
  assert.equal((await first).ok, false)
  assert.equal((await second).ok, false)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.state.calls.some(call=>call.table==='neural_notes'), false)
  paused.release()
})

test('a non-abortable stale response after page-cache restoration cannot overwrite a newer edit', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note('n1', 'Original'))
  await h.engine.sync('notes', 'A')
  const from = h.client.from
  h.client.from = name => {
    const table = from(name), select = table.select
    table.select = () => { const query = select(); query.abortSignal = undefined; return query }
    return table
  }
  const paused = h.pause('select', 'neural_notes')
  const pull = h.engine.load('notes', 'A')
  await paused.entered
  h.engine.change('notes', 'A', note('n1', 'Newer offline edit'))
  const before = new Map(h.state.storage)
  h.engine.suspendNavigation()
  h.engine.resumeNavigation()
  paused.release()
  assert.equal((await pull).ok, false)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.engine.read('notes', 'A')[0].content, 'Newer offline edit')
})

test('same-account token metadata refresh cannot unpause a cached document or restore an account name after switching', () => {
  const h = harness()
  h.engine.suspendNavigation()
  h.engine.setOwner('A', { user_metadata: { full_name: 'Google A' } })
  assert.throws(()=>h.engine.change('notes', 'A', note()), /paused/)
  h.switchTo('B')
  h.engine.resumeNavigation()
  assert.equal(h.engine.getAccountName(), '')
  assert.throws(()=>h.engine.change('notes', 'A', note()), /Account changed/)
})

test('navigation interrupts retry backoff so a cached timer cannot pin the data queue indefinitely', async t => {
  const entered = deferred(), timer = deferred()
  t.after(timer.resolve)
  const h = harness({ sleep: () => { entered.resolve(); return timer.promise } })
  h.engine.change('notes', 'A', note())
  h.state.failures.set('upsert:neural_notes', { remaining: 1, status: 503 })
  let settled = false
  const work = h.engine.sync('notes', 'A').then(result => { settled = true; return result })
  await entered.promise
  const before = new Map(h.state.storage)
  h.engine.suspendNavigation()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(settled, true)
  assert.equal((await work).ok, false)
  assert.deepEqual(h.state.storage, before)
})

for (const outcome of ['B', null, 'error']) test(`cached account stays hidden until session restoration verifies ${outcome || 'guest'}`, async () => {
  const h = harness(), session = deferred(), calls = []
  h.engine.setOwner('A', { user_metadata: { full_name: 'Google A' } })
  h.engine.change('notes', 'A', note('private-A'))
  const before = new Map(h.state.storage)
  const lifecycle = createNavigationLifecycle({ engine: h.engine,
    writer: { isWritable: () => true, suspendNavigation: () => calls.push('writer-paused'), resumeNavigation: () => calls.push('writer-resumed'), requestHandoff: async () => ({ ok: true }) },
    returns: { reserve: id => calls.push(['reserved', id]), leave() {}, fromPageCache: async () => {}, claim: async id => { calls.push(['claimed', id]); return false } },
    getSession: () => session.promise,
    activate: (value, deferredReturn) => { assert.equal(deferredReturn, true); h.engine.setOwner(value?.user?.id || null, value?.user) },
  })
  lifecycle.depart()
  assert.equal(h.engine.getOwner(), undefined)
  assert.equal(h.engine.getAccountName(), '')
  assert.equal(lifecycle.paused(), true)
  const restore = lifecycle.restore({ persisted: true })
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(h.engine.getOwner(), undefined)
  assert.equal(calls.includes('writer-resumed'), false)
  session.resolve(outcome === 'error' ? { error: new Error('Isolated session failure') } : { data: { session: outcome ? { user: { id: outcome, user_metadata: { full_name: 'Google B' } } } : null } })
  await restore
  if (outcome === 'error') {
    assert.equal(h.engine.getOwner(), undefined)
    assert.match(lifecycle.getError(), /Reload this tab/)
    assert.equal(calls.includes('writer-resumed'), false)
  } else {
    assert.equal(h.engine.getOwner(), outcome)
    assert.equal(h.engine.getAccountName(), outcome ? 'Google B' : '')
    assert.equal(calls.includes('writer-resumed'), true)
  }
  assert.deepEqual(h.state.storage, before)
})

test('a second navigation invalidates a delayed session restoration before it can reveal an account', async () => {
  const h = harness(), session = deferred(), resumed = []
  const lifecycle = createNavigationLifecycle({ engine: h.engine,
    writer: { isWritable: () => false, suspendNavigation() {}, resumeNavigation: () => resumed.push(true) },
    returns: { leave() {}, fromPageCache: async () => {}, claim: async () => false },
    getSession: () => session.promise,
    activate: value => h.engine.setOwner(value.user.id),
  })
  lifecycle.depart()
  const restore = lifecycle.restore({ persisted: true })
  await tick()
  lifecycle.depart()
  session.resolve({ data: { session: { user: { id: 'A' } } } })
  await restore
  assert.equal(h.engine.getOwner(), undefined)
  assert.equal(lifecycle.paused(), true)
  assert.equal(resumed.length, 0)
})

test('a concurrent auth event forces session revalidation before a cached account becomes editable', async () => {
  const h = harness(), first = deferred(), seen = []
  let calls = 0
  const lifecycle = createNavigationLifecycle({ engine: h.engine,
    writer: { isWritable: () => false, suspendNavigation() {}, resumeNavigation() {} },
    returns: { leave() {}, fromPageCache: async () => {}, claim: async () => false },
    getSession: () => ++calls === 1 ? first.promise : Promise.resolve({ data: { session: { user: { id: 'B' } } } }),
    activate: value => { seen.push(value.user.id); h.engine.setOwner(value.user.id) },
  })
  lifecycle.depart()
  const restore = lifecycle.restore({ persisted: true })
  await tick()
  lifecycle.authChanged()
  first.resolve({ data: { session: { user: { id: 'A' } } } })
  await restore
  assert.deepEqual(seen, ['B'])
  assert.equal(h.engine.getOwner(), 'B')
})

test('navigation cancels queued native data-lock requests without clearing unsynced records', async t => {
  const c = coordination(), gate = deferred(), entered = deferred()
  const blocker = c.locks.request('atuw-data:user:A', async () => { entered.resolve(); await gate.promise })
  t.after(async () => { gate.resolve(); await blocker })
  await entered.promise
  const h = harness({ locks: c.locks })
  h.engine.change('notes', 'A', note())
  const before = new Map(h.state.storage)
  const queued = h.engine.sync('notes', 'A')
  await tick()
  h.engine.suspendNavigation()
  assert.equal((await queued).ok, false)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.state.calls.length, 0)
})

test('a hung SDK session restoration fails closed and cannot reveal a later stale account response', async () => {
  const h = harness(), session = deferred(), resumed = []
  const lifecycle = createNavigationLifecycle({ engine: h.engine, timeoutMs: 1,
    writer: { isWritable: () => false, suspendNavigation() {}, resumeNavigation: () => resumed.push(true) },
    returns: { leave() {}, fromPageCache: async () => {}, claim: async () => false },
    getSession: () => session.promise,
    activate: value => h.engine.setOwner(value.user.id),
  })
  lifecycle.depart()
  await lifecycle.restore({ persisted: true })
  assert.match(lifecycle.getError(), /Reload this tab/)
  assert.equal(h.engine.getOwner(), undefined)
  session.resolve({ data: { session: { user: { id: 'A' } } } })
  await tick()
  assert.equal(h.engine.getOwner(), undefined)
  assert.equal(resumed.length, 0)
})

test('an activation failure remasks the cached account and keeps editing closed', async () => {
  const h = harness()
  const lifecycle = createNavigationLifecycle({ engine: h.engine,
    writer: { isWritable: () => false, suspendNavigation() {}, resumeNavigation() {} },
    returns: { leave() {}, fromPageCache: async () => {}, claim: async () => false },
    getSession: async () => ({ data: { session: { user: { id: 'B' } } } }),
    activate: () => { h.engine.setOwner('B'); throw new Error('Disposable activation failure') },
  })
  lifecycle.depart()
  await lifecycle.restore({ persisted: true })
  assert.equal(h.engine.getOwner(), undefined)
  assert.equal(lifecycle.paused(), true)
  assert.match(lifecycle.getError(), /Reload this tab/)
})

test('navigation during account reset preserves local data and its paused reset marker for a safe retry', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note('A-note'))
  h.switchTo('B'); h.engine.change('notes', 'B', note('B-unsynced'))
  const other = h.storage.getItem('atuw:v2:user:B:notes')
  h.switchTo('A')
  const gate = h.pause('delete', 'tasks')
  const reset = h.engine.reset('A')
  await gate.entered
  const current = h.storage.getItem('atuw:v2:user:A:notes')
  h.engine.suspendNavigation()
  await assert.rejects(reset, /Reset incomplete/)
  assert.equal(h.storage.getItem('atuw:v2:user:A:notes'), current)
  assert.equal(h.storage.getItem('atuw:v2:user:B:notes'), other)
  assert.ok(h.engine.status('A').reset)
  gate.release(); h.engine.resumeNavigation()
  await h.engine.reset('A')
  assert.equal(h.engine.status('A').reset, null)
  assert.equal(h.storage.getItem('atuw:v2:user:B:notes'), other)
})
