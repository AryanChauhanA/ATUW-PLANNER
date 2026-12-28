import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReloadReturn } from '../src/utils/reloadReturn.js'
import { createWriterLease } from '../src/utils/writerLease.js'
import { createDataEngine } from '../src/utils/dataEngine.js'
import { coordination, memory, tick } from './leaseHarness.mjs'
import { deferred } from './dataHarness.mjs'

function setup(options = {}) {
  const c = coordination(), storage = memory(), documents = [], epochs = new Map()
  const manager = (session = memory(), extra = {}) => {
    const value = createReloadReturn({ locks: c.locks, storage, session, getEpoch: id => epochs.get(id) || 0, graceMs: 10, ttlMs: 1000, ...options, ...extra })
    documents.push({ dispose: value.dispose })
    return value
  }
  const cleanup = () => documents.forEach(doc => doc.dispose())
  return { ...c, storage, manager, cleanup, epochs, documents }
}

test('a departure ticket cannot trigger takeover on same-document focus or token refresh', async t => {
  const h = setup(); t.after(h.cleanup)
  const r = h.manager(); await r.ready
  assert.equal(r.reserve('A'), true)
  let requests = 0
  for (let i = 0; i < 4; i++) assert.equal(await r.claim('A', () => { requests++; return { ok: true } }), false)
  assert.equal(requests, 0)
})

test('only a new matching document may claim once; a cloned live tab loses inherited credentials', async t => {
  const h = setup(); t.after(h.cleanup)
  const session = memory(), original = h.manager(session)
  await original.ready
  original.reserve('A')
  const clone = h.manager(memory(session.map))
  await clone.ready
  assert.equal(await clone.claim('A', () => assert.fail('cloned tab cannot claim')), false)
  original.dispose(); await tick()
  const returning = h.manager(session); await returning.ready
  let requests = 0
  assert.equal(await returning.claim('A', () => { requests++; return { ok: true } }), true)
  assert.equal(await returning.claim('A', () => assert.fail('token refresh cannot retry')), false)
  returning.complete('A')
  assert.equal(requests, 1)
  assert.equal(session.getItem('atuw:return-ticket'), null)
})

test('account mismatch, account changes, reset epochs and expiry invalidate return rights', async t => {
  let time = 100
  const h = setup({ now: () => time }); t.after(h.cleanup)
  for (const invalidation of ['other-account', 'account-change', 'reset', 'expiry', 'manual']) {
    const session = memory(), old = h.manager(session); await old.ready
    old.reserve('A'); old.dispose(); await tick()
    const next = h.manager(session); await next.ready
    if (invalidation === 'account-change') next.abandon()
    if (invalidation === 'reset') h.epochs.set('A', (h.epochs.get('A') || 0) + 1)
    if (invalidation === 'expiry') time += 1001
    if (invalidation === 'manual') next.cancel('A', true)
    assert.equal(await next.claim(invalidation === 'other-account' ? 'B' : 'A', () => assert.fail(invalidation)), false)
    next.dispose()
  }
})

test('a genuinely closed writer gives its replacement only a bounded grace; storage failures cannot grant priority', async t => {
  const sleeps = [], h = setup({ sleep: async ms => { sleeps.push(ms) } }); t.after(h.cleanup)
  const old = h.manager(); await old.ready
  old.reserve(null); old.dispose(); await tick()
  const reader = h.manager(); await reader.ready
  await reader.wait(null)
  assert.deepEqual(sleeps, [10])
  assert.equal(await reader.claim(null, () => assert.fail('unrelated tab has no return right')), false)
  const unavailable = h.manager({ getItem() { throw new Error('Unavailable') } })
  await unavailable.ready
  assert.equal(unavailable.reserve(null), false)
  assert.equal(await unavailable.claim(null, () => assert.fail()), false)
})

test('failed cooperative return is not retried on focus/token refresh and does not mutate data', async t => {
  const h = setup(); t.after(h.cleanup)
  const session = memory(), old = h.manager(session); await old.ready
  old.reserve('A'); old.dispose(); await tick()
  const next = h.manager(session); await next.ready
  const before = new Map(h.storage.map)
  let calls = 0
  assert.equal(await next.claim('A', () => { calls++; return { ok: false } }), false)
  assert.equal(await next.claim('A', () => { calls++; return { ok: true } }), false)
  assert.equal(calls, 1)
  assert.deepEqual(h.storage.map, before)
})

for (const owner of [null, 'A']) test(`native cooperative ${owner || 'guest'} reload return preserves pending notes and never enables two writers`, async t => {
  const h = setup(); t.after(h.cleanup)
  const docs = []
  const assertExclusive = () => assert.ok(docs.filter(doc => doc.lease.isWritable(owner)).length <= 1)
  function document(session) {
    const resume = h.manager(session)
    let engine
    const lease = createWriterLease(h.locks, () => { assertExclusive(); if (lease.isWritable(owner)) resume.complete(owner) }, {
      start: resume.ready, channel: h.channel(), intent: h.intent, timeoutMs: 1000,
      reload: async id => { await resume.wait(id); await engine.settleWorkspace(id) },
      beforeYield: id => engine.settleWorkspace(id),
    })
    engine = createDataEngine({ client: {}, storage: h.storage, locks: h.locks, writeAccess: lease.isWritable })
    engine.setOwner(owner)
    const doc = { resume, lease, engine, dispose() { lease.dispose(); resume.dispose() } }
    docs.push(doc); h.documents.push(doc)
    lease.activate(owner)
    return doc
  }
  const session = memory(), old = document(session)
  await old.resume.ready; await tick(); await tick()
  assert.equal(old.lease.isWritable(owner), true)
  old.engine.change('notes', owner, { id: 'pending', content: 'Offline edit' })
  const key = `atuw:v2:${owner ? `user:${owner}` : 'guest'}:notes`
  const saved = h.storage.getItem(key)
  const reader = document(memory()); await reader.resume.ready; await tick()
  assert.equal(reader.lease.isWritable(owner), false)
  old.resume.reserve(owner); old.dispose(); await tick()
  const next = document(session)
  await next.resume.claim(owner, () => next.lease.requestHandoff(owner))
  await tick(); await tick()
  assert.equal(next.lease.isWritable(owner), true)
  assert.equal(reader.lease.isWritable(owner), false)
  assert.equal(h.storage.getItem(key), saved)
  assert.throws(() => reader.engine.change('notes', owner, { id: 'blocked' }), /read-only/)
  assertExclusive()
})

test('navigation releases native ownership even while its fresh-state load is still pending', async t => {
  const c = coordination()
  let finish
  const load = new Promise(resolve => { finish = resolve })
  const old = createWriterLease(c.locks, () => {}, { reload: () => load })
  const next = createWriterLease(c.locks)
  t.after(() => { finish(); old.dispose(); next.dispose() })
  old.activate(null); await tick()
  assert.equal(old.isWritable(null), false)
  next.activate(null); await tick()
  old.suspendNavigation()
  await tick(); await tick()
  assert.equal(next.isWritable(null), true)
  finish(); await tick()
  assert.equal(old.isWritable(null), false)
})

test('navigation cancels a grace wait and a delayed matching account can return after SDK initialization', async t => {
  let release, waiting
  const entered = new Promise(resolve => { waiting = resolve })
  const h = setup({ sleep: () => { waiting(); return new Promise(resolve=>{ release = resolve }) } }); t.after(h.cleanup)
  const session = memory(), old = h.manager(session); await old.ready
  old.reserve('A'); old.dispose(); await tick()
  const reader = h.manager(); await reader.ready
  const grace = reader.wait('A'); await entered
  reader.leave(); await grace
  assert.equal(await reader.claim('A', () => assert.fail()), false)
  const next = h.manager(session); await next.ready
  // This is an isolated account/session model, not a simulated browser sign-in.
  let calls = 0
  assert.equal(await next.claim('B', () => assert.fail()), false)
  assert.equal(await next.claim('A', async () => { calls++; return { ok: true } }), true)
  assert.equal(calls, 1)
  release()
})

test('a native grant during handoff arbitration cannot strand its own tab in the waiting phase', async t => {
  const c = coordination(), blocker = deferred(), entered = deferred(), queried = deferred(), query = deferred(), load = deferred()
  const occupied = c.locks.request('atuw-writer:guest', async () => { entered.resolve(); await blocker.promise })
  await entered.promise
  const baseQuery = c.locks.query
  c.locks.query = async () => { queried.resolve(); await query.promise; return baseQuery() }
  const lease = createWriterLease(c.locks, () => {}, { channel: c.channel(), intent: c.intent, reload: () => load.promise, timeoutMs: 1000 })
  t.after(async () => { blocker.resolve(); query.resolve(); load.resolve(); lease.dispose(); await occupied })
  lease.activate(null)
  const request = lease.requestHandoff(null)
  await queried.promise
  blocker.resolve(); await occupied; await tick()
  assert.equal(lease.isWritable(null), false)
  query.resolve()
  assert.equal((await request).ok, false, 'load is still gated, so success must not be reported early')
  load.resolve(); await tick(); await tick()
  assert.equal(lease.isWritable(null), true)
})
