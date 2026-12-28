import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness, note, task, completion } from './dataHarness.mjs'
import { toHistory, toSettings } from '../src/utils/dataModel.js'

test('unassigned legacy originals are archived idempotently and never automatically attributed or uploaded', async () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  const originals = new Map(h.state.storage)
  h.engine.preserveLegacy()
  const archive = h.storage.getItem('atuw:v2:legacy-recovery')
  h.engine.preserveLegacy()
  assert.equal(h.storage.getItem('atuw:v2:legacy-recovery'), archive)
  for (const [key, value] of originals) assert.equal(h.storage.getItem(key), value)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
  h.switchTo(null)
  assert.deepEqual(h.engine.read('tasks', null), [])
  h.switchTo('A')
  await h.engine.refresh('notes', 'A')
  assert.equal(h.state.calls.some(call => call.op === 'upsert'), false)
})

test('explicit legacy import uses fresh IDs, preserves note parents and originals, and is idempotent after restart', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note('hub'), { ...note('child'), parentId: 'hub' }]))
  assert.deepEqual(h.engine.importData('A', 'legacy'), { tasks: 1, notes: 2 })
  const notes = h.engine.read('notes', 'A')
  assert.notEqual(notes[0].id, 'hub')
  assert.equal(notes[1].parentId, notes[0].id)
  assert.deepEqual(h.restart().importData('A', 'legacy'), { tasks: 0, notes: 0 })
  assert.equal(JSON.parse(h.storage.getItem('atuw_tasks'))[0].id, 't1')
})

test('checkpoint scoped cache and offline outbox migrate together without removing originals', async () => {
  const h = harness()
  h.storage.setItem('atuw_neural_notes:A', JSON.stringify([note()]))
  h.storage.setItem('atuw_neural_notes:pending:A', '["n1"]')
  h.storage.setItem('atuw_neural_notes:deleted:A', '["gone"]')
  h.table('neural_notes').set('gone', { id: 'gone', user_id: 'A', content: '' })
  assert.equal(h.engine.read('notes', 'A')[0].id, 'n1')
  await h.engine.refresh('notes', 'A')
  assert.equal(h.table('neural_notes').has('n1'), true)
  assert.equal(h.table('neural_notes').has('gone'), false)
  assert.equal(h.storage.getItem('atuw_neural_notes:pending:A'), '["n1"]')
})

test('guest import copies rather than moves data and cannot upload original IDs owned by another account', async () => {
  const h = harness()
  h.switchTo(null)
  h.engine.change('tasks', null, task())
  h.engine.change('notes', null, note())
  h.switchTo('A')
  h.engine.importData('A', 'guest')
  await h.engine.sync('tasks', 'A')
  assert.equal(h.engine.read('tasks', null)[0].id, 't1')
  assert.notEqual(h.engine.read('tasks', 'A')[0].id, 't1')
  assert.equal(h.table('tasks').has('t1'), false)
  assert.deepEqual(h.engine.importData('A', 'guest'), { tasks: 0, notes: 0 })
})

test('malformed legacy and scoped data fail without overwriting their source', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', '{broken')
  assert.throws(() => h.engine.importData('A', 'legacy'))
  assert.equal(h.storage.getItem('atuw_tasks'), '{broken')
  h.storage.setItem('atuw_neural_notes:A', '{broken')
  assert.throws(() => h.engine.read('notes', 'A'), /original has been preserved/)
  assert.equal(h.storage.getItem('atuw_neural_notes:A'), '{broken')
})

for (const deletion of [false, true]) test(`delayed note pull cannot undo a newer ${deletion ? 'deletion' : 'edit'}`, async () => {
  const h = harness()
  h.table('neural_notes').set('n1', { id: 'n1', user_id: 'A', content: 'old', metadata: { title: 'old' } })
  await h.engine.load('notes', 'A')
  const gate = h.pause('select', 'neural_notes')
  const load = h.engine.load('notes', 'A')
  await gate.entered
  if (deletion) h.engine.save('notes', 'A', [], [], ['n1'])
  else h.engine.change('notes', 'A', note('n1', 'new'))
  const sync = h.engine.sync('notes', 'A')
  gate.release()
  await Promise.all([load, sync])
  assert.equal(deletion ? h.engine.read('notes', 'A').length : h.engine.read('notes', 'A')[0].content, deletion ? 0 : 'new')
  assert.equal(deletion ? h.table('neural_notes').has('n1') : h.table('neural_notes').get('n1').content, deletion ? false : 'new')
})

test('edit made during note upload remains pending until its own successful upload', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note('n1', 'first'))
  const gate = h.pause('upsert', 'neural_notes')
  const sync = h.engine.sync('notes', 'A')
  await gate.entered
  h.engine.change('notes', 'A', note('n1', 'second'))
  gate.release()
  await sync
  assert.equal(h.table('neural_notes').get('n1').content, 'first')
  assert.equal(h.engine.read('notes', 'A')[0].content, 'second')
  await h.engine.sync('notes', 'A')
  assert.equal(h.table('neural_notes').get('n1').content, 'second')
})

test('offline notes edits and tombstones survive restarting the engine', async () => {
  const h = harness()
  h.state.online = false
  h.engine.change('notes', 'A', note())
  await h.engine.sync('notes', 'A')
  const engine = h.restart()
  h.state.online = true
  await engine.refresh('notes', 'A')
  h.state.online = false
  engine.save('notes', 'A', [], [], ['n1'])
  await engine.sync('notes', 'A')
  const restarted = h.restart()
  h.state.online = true
  await restarted.refresh('notes', 'A')
  assert.deepEqual(restarted.read('notes', 'A'), [])
  assert.equal(h.table('neural_notes').size, 0)
})

test('stalled account A notes do not block B and stale A responses are discarded', async () => {
  const h = harness()
  h.table('neural_notes').set('a', { id: 'a', user_id: 'A', content: 'A' })
  h.table('neural_notes').set('b', { id: 'b', user_id: 'B', content: 'B' })
  const gate = h.pause('select', 'neural_notes')
  const old = h.engine.load('notes', 'A')
  await gate.entered
  h.switchTo('B')
  h.state.waits.delete('select:neural_notes')
  assert.equal((await h.engine.load('notes', 'B')).ok, true)
  gate.release()
  assert.equal((await old).ok, false)
  assert.deepEqual(h.engine.read('notes', 'A'), [])
  assert.equal(h.engine.read('notes', 'B')[0].content, 'B')
})

test('queued uploads cannot follow the current session into another account', async () => {
  const h = harness()
  const gate = h.pause('select', 'tasks')
  const load = h.engine.load('tasks', 'A')
  await gate.entered
  h.engine.change('notes', 'A', note())
  const upload = h.engine.sync('notes', 'A')
  h.switchTo('B')
  gate.release()
  await Promise.all([load, upload])
  assert.equal(h.table('neural_notes').size, 0)
  assert.throws(() => h.engine.change('notes', 'A', note()), /Account changed/)
})

test('old editor/snapshot tickets remain invalid after switching A to B and back to A', () => {
  const h = harness()
  const ticket = { auth: h.engine.getAuthVersion(), epoch: h.engine.getEpoch('A') }
  h.switchTo('B')
  h.switchTo('A')
  assert.throws(() => h.engine.assertOwner('A', ticket), /Account changed/)
})

test('offline completion and undo merge with remote history and survive restart', async () => {
  const h = harness()
  h.table('user_settings').set('A', { user_id: 'A', daily_history: { '2026-12-28': ['remote', 'undo'] }, settings: { accentColor: 'amber' } })
  h.state.online = false
  h.engine.change('completions', 'A', completion('local'))
  h.engine.change('completions', 'A', completion('undo', false))
  await h.engine.sync('completions', 'A')
  const engine = h.restart()
  assert.equal(toHistory(engine.read('completions', 'A'))['2026-12-28'][0], 'local')
  h.state.online = true
  await engine.refresh('completions', 'A')
  assert.deepEqual(h.table('user_settings').get('A').daily_history['2026-12-28'].sort(), ['local', 'remote'])
  assert.equal(h.table('user_settings').get('A').settings.accentColor, 'amber')
})

test('delayed history response cannot overwrite a completion checked while loading', async () => {
  const h = harness()
  const gate = h.pause('select', 'user_settings')
  const load = h.engine.load('completions', 'A')
  await gate.entered
  h.engine.change('completions', 'A', completion('local'))
  gate.release()
  await load
  assert.deepEqual(toHistory(h.engine.read('completions', 'A'))['2026-12-28'], ['local'])
})

test('settings are scoped and uploading one preference preserves unrelated cloud settings and history', async () => {
  const h = harness()
  h.table('user_settings').set('A', { user_id: 'A', settings: { displayName: 'A', audioChimes: false }, daily_history: { '2026-12-28': ['remote'] } })
  await h.engine.load('settings', 'A')
  h.engine.change('settings', 'A', { id: 'accentColor', value: 'amber' })
  h.switchTo('B')
  assert.equal(toSettings(h.engine.read('settings', 'B')).displayName, '')
  await h.engine.sync('settings', 'A')
  assert.equal(h.table('user_settings').has('B'), false)
  h.switchTo('A')
  await h.engine.sync('settings', 'A')
  assert.deepEqual(h.table('user_settings').get('A').settings, { displayName: 'A', audioChimes: false, accentColor: 'amber' })
  assert.deepEqual(h.table('user_settings').get('A').daily_history['2026-12-28'], ['remote'])
})

test('snapshots are scoped and offline snapshot deletions do not return on reconnect', async () => {
  const h = harness()
  h.engine.change('snapshots', 'A', { id: 's1', name: 'A only', tasks: [task()] })
  await h.engine.sync('snapshots', 'A')
  h.switchTo('B')
  await h.engine.load('snapshots', 'B')
  assert.deepEqual(h.engine.read('snapshots', 'B'), [])
  h.switchTo('A')
  h.state.online = false
  h.engine.save('snapshots', 'A', [], [], ['s1'])
  await h.engine.sync('snapshots', 'A')
  h.state.online = true
  await h.engine.refresh('snapshots', 'A')
  assert.equal(h.table('schedule_history').size, 0)
})

test('partial factory reset retains local recovery data, freezes sync across restart, and safely retries', async () => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  h.engine.change('notes', 'A', note())
  await h.engine.sync('tasks', 'A')
  await h.engine.sync('notes', 'A')
  h.state.failures.set('delete:neural_notes', { remaining: 3 })
  await assert.rejects(h.engine.reset('A'), /Reset incomplete/)
  assert.equal(h.table('tasks').size, 0)
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  const engine = h.restart()
  assert.ok(engine.status('A').reset)
  assert.throws(() => engine.change('notes', 'A', note()), /Reset pending/)
  assert.equal((await engine.sync('tasks', 'A')).ok, false)
  await engine.reset('A')
  assert.equal(engine.status('A').reset, null)
  assert.deepEqual(engine.read('notes', 'A'), [])
  assert.deepEqual(engine.read('tasks', 'A'), [])
  assert.equal(h.table('neural_notes').size, 0)
})

test('factory reset clears only intended account; other accounts, guest outboxes and legacy originals survive', async () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task('legacy')]))
  h.storage.setItem('atuw_neural_notes:A', JSON.stringify([note('old-a')]))
  h.engine.preserveLegacy()
  h.engine.change('notes', 'A', note())
  h.engine.change('completions', 'A', completion('t1'))
  h.switchTo('B')
  h.engine.change('tasks', 'B', task('b'))
  h.engine.change('notes', 'B', note('b'))
  h.switchTo(null)
  h.engine.change('tasks', null, task('guest'))
  const protectedEntries = [...h.state.storage].filter(([key]) => key.includes('user:B:') || key.includes(':guest:') || key.includes('legacy') || key === 'atuw_tasks')
  h.switchTo('A')
  await h.engine.reset('A')
  for (const [key, value] of protectedEntries) assert.equal(h.storage.getItem(key), value, key)
  assert.equal(h.storage.getItem('atuw_neural_notes:A'), null)
  assert.deepEqual(h.restart().read('notes', 'A'), [])
  assert.deepEqual(h.engine.read('completions', 'A'), [])
})

test('outstanding pull cannot restore data after reset begins', async () => {
  const h = harness()
  h.table('neural_notes').set('n1', { id: 'n1', user_id: 'A', content: 'old' })
  const gate = h.pause('select', 'neural_notes')
  const load = h.engine.load('notes', 'A')
  await gate.entered
  const reset = h.engine.reset('A')
  gate.release()
  await Promise.all([load, reset])
  assert.deepEqual(h.engine.read('notes', 'A'), [])
  assert.equal(h.table('neural_notes').size, 0)
})

test('outstanding upload settles before reset deletes cloud data; old queued writes cannot resurrect it', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  const gate = h.pause('upsert', 'neural_notes')
  const upload = h.engine.sync('notes', 'A')
  await gate.entered
  const queued = h.engine.refresh('notes', 'A')
  const reset = h.engine.reset('A')
  gate.release()
  await Promise.all([upload, queued, reset])
  assert.equal(h.table('neural_notes').size, 0)
  assert.deepEqual(h.engine.read('notes', 'A'), [])
})

test('account switch during reset stops subsequent cloud deletes and keeps recovery gate', async () => {
  const h = harness()
  const gate = h.pause('delete', 'tasks')
  const reset = h.engine.reset('A')
  await gate.entered
  h.switchTo('B')
  gate.release()
  await assert.rejects(reset, /Reset incomplete/)
  assert.equal(h.state.calls.some(call => call.table === 'neural_notes'), false)
  assert.ok(h.engine.status('A').reset)
})

test('guest reset sends no cloud requests and does not affect signed-in cache', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  h.switchTo(null)
  h.engine.change('notes', null, note('guest'))
  await h.engine.reset(null)
  assert.equal(h.state.calls.length, 0)
  assert.deepEqual(h.engine.read('notes', null), [])
  assert.equal(h.engine.read('notes', 'A').length, 1)
})

test('clear schedule resets tasks only, preserving notes, settings and history', async () => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  h.engine.change('notes', 'A', note())
  h.engine.change('completions', 'A', completion('t1'))
  h.engine.change('settings', 'A', { id: 'displayName', value: 'A' })
  await h.engine.reset('A', true)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
  assert.equal(h.engine.read('notes', 'A').length, 1)
  assert.equal(h.engine.read('completions', 'A').length, 1)
  assert.equal(toSettings(h.engine.read('settings', 'A')).displayName, 'A')
  assert.deepEqual(h.state.calls.map(call => call.table), ['tasks'])
})

test('transient failures use at most three attempts; permanent failures do not retry', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  h.state.failures.set('upsert:neural_notes', { remaining: 2 })
  assert.equal((await h.engine.sync('notes', 'A')).ok, true)
  assert.equal(h.state.calls.filter(call => call.op === 'upsert').length, 3)
  h.engine.change('notes', 'A', note('n1', 'new'))
  h.state.failures.set('upsert:neural_notes', { remaining: 10, status: 403 })
  assert.equal((await h.engine.sync('notes', 'A')).ok, false)
  assert.equal(h.state.calls.filter(call => call.op === 'upsert').length, 4)
  assert.equal(h.engine.read('notes', 'A')[0].content, 'new')
})

test('timed out requests abort without overlapping retry requests', async () => {
  const h = harness({ timeoutMs: 20 })
  h.engine.change('notes', 'A', note())
  const gate = h.pause('upsert', 'neural_notes')
  assert.equal((await h.engine.sync('notes', 'A')).ok, false)
  assert.equal(h.state.calls.filter(call => call.op === 'upsert').length, 1)
  assert.equal(h.engine.read('notes', 'A').length, 1)
  gate.release()
})

test('repeated refresh requests coalesce instead of growing an unbounded queue', async () => {
  const h = harness()
  const gate = h.pause('select', 'neural_notes')
  const work = Array.from({ length: 10 }, () => h.engine.refresh('notes', 'A'))
  await gate.entered
  gate.release()
  await Promise.all(work)
  assert.equal(h.state.calls.filter(call => call.op === 'select').length, 1)
})

test('storage failure cannot save an edit without its outbox marker or destroy earlier data', () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  const before = h.storage.getItem('atuw:v2:user:A:notes')
  h.state.quota = true
  assert.throws(() => h.engine.change('notes', 'A', note('n1', 'new')), /Quota/)
  assert.equal(h.storage.getItem('atuw:v2:user:A:notes'), before)
})

test('authentication errors never fall back to deleting a guest workspace', async () => {
  const h = harness()
  h.state.authError = new Error('Session unavailable')
  await assert.rejects(h.engine.reset('A'), /Reset incomplete/)
  assert.equal(h.state.calls.length, 0)
  assert.ok(h.engine.status('A').reset)
})

for (const name of ['settings', 'completions', 'snapshots']) test(`delayed ${name} load is rejected on account switching`, async () => {
  const h = harness()
  const table = name === 'snapshots' ? 'schedule_history' : 'user_settings'
  const row = name === 'snapshots'
    ? { id: 'sA', user_id: 'A', snapshot_data: { name: 'A', tasks: [task()] } }
    : { user_id: 'A', settings: { displayName: 'A' }, daily_history: { '2026-12-28': ['A-task'] } }
  h.table(table).set(name === 'snapshots' ? 'sA' : 'A', row)
  const gate = h.pause('select', table)
  const load = h.engine.load(name, 'A')
  await gate.entered
  h.switchTo('B')
  gate.release()
  assert.equal((await load).ok, false)
  assert.deepEqual(h.engine.read(name, 'A'), [])
  assert.deepEqual(h.engine.read(name, 'B'), [])
})

for (const table of ['tasks', 'neural_notes', 'schedule_history', 'user_settings']) test(`factory reset detects ${table} deletion errors and never reports success`, async () => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  h.engine.change('notes', 'A', note())
  h.state.failures.set(`delete:${table}`, { remaining: 1, status: 403 })
  await assert.rejects(h.engine.reset('A'), /Reset incomplete/)
  assert.ok(h.engine.status('A').reset)
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  assert.equal(h.engine.read('notes', 'A').length, 1)
})

test('interrupted local reset keeps its gate until a successful retry', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  const gate = h.pause('delete', 'user_settings')
  const reset = h.engine.reset('A')
  await gate.entered
  h.state.quota = true
  gate.release()
  await assert.rejects(reset, /Reset incomplete/)
  assert.ok(h.engine.status('A').reset)
  h.state.quota = false
  await h.engine.reset('A')
  assert.deepEqual(h.engine.read('notes', 'A'), [])
})

test('reset import mappings prevent legacy data automatically returning or duplicating after reset', async () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.engine.importData('A', 'legacy')
  await h.engine.reset('A')
  assert.deepEqual(h.restart().importData('A', 'legacy'), { tasks: 0, notes: 0 })
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
  assert.equal(JSON.parse(h.storage.getItem('atuw_tasks'))[0].id, 't1')
})

test('duplicate IDs are held for review before any legacy records are imported', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note(), note()]))
  assert.throws(() => h.engine.importData('A', 'legacy'), /Duplicate/)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
})

test('unresolved authentication cannot be treated as a guest reset', async () => {
  const h = harness()
  h.engine.setOwner(undefined)
  await assert.rejects(h.engine.reset(undefined), /Account changed/)
  assert.equal(h.state.calls.length, 0)
  assert.equal(h.storage.getItem('atuw:v2:guest:control'), null)
})
