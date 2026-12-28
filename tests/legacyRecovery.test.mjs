import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness, task, note, completion } from './dataHarness.mjs'

test('empty, guest-only and legacy history/settings data do not offer older task/note recovery', () => {
  const h = harness()
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
  h.storage.setItem('atuw_history', JSON.stringify({ '2026-12-28': ['old'] }))
  h.storage.setItem('atuw_username', 'Older name')
  h.storage.setItem('atuw_tasks', '[]')
  h.storage.setItem('atuw_neural_notes', '[]')
  h.switchTo(null)
  h.engine.change('tasks', null, task('guest'))
  h.engine.change('notes', null, note('guest'))
  h.switchTo('A')
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
})

for (const name of ['tasks', 'notes']) test(`unimported legacy ${name} alone enable recovery for the current workspace`, () => {
  const h = harness()
  h.storage.setItem(name === 'tasks' ? 'atuw_tasks' : 'atuw_neural_notes', JSON.stringify([name === 'tasks' ? task() : note()]))
  const before = new Map(h.state.storage)
  assert.deepEqual(h.engine.legacyRecoveryOffer('A'), { tasks: name === 'tasks' ? 1 : 0, notes: name === 'notes' ? 1 : 0 })
  assert.deepEqual(h.state.storage, before, 'eligibility query must not write or archive originals')
  h.switchTo(null)
  assert.ok(h.engine.legacyRecoveryOffer(null))
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
})

test('recovery disappears after copying all legacy items, survives restart and never duplicates copies', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  assert.deepEqual(h.engine.legacyRecoveryOffer('A'), { tasks: 1, notes: 1 })
  assert.deepEqual(h.engine.importData('A', 'legacy'), { tasks: 1, notes: 1 })
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
  assert.equal(h.restart().legacyRecoveryOffer('A'), null)
  assert.deepEqual(h.engine.importData('A', 'legacy'), { tasks: 0, notes: 0 })
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  assert.equal(h.engine.read('notes', 'A').length, 1)
})

test('eligibility uses the same preserved archive as recovery when original keys are no longer present', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.engine.preserveLegacy()
  h.storage.removeItem('atuw_tasks')
  assert.deepEqual(h.engine.legacyRecoveryOffer('A'), { tasks: 1, notes: 0 })
  h.engine.importData('A', 'legacy')
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
  assert.ok(h.storage.getItem('atuw:v2:legacy-recovery'))
})

test('already recovered task IDs do not hide notes still eligible after a partial copy', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  const write = h.storage.setItem
  h.storage.setItem = (key, value) => {
    if (key === 'atuw:v2:user:A:notes') throw new Error('Interrupted note storage')
    write(key, value)
  }
  assert.throws(() => h.engine.importData('A', 'legacy'), /Interrupted/)
  h.storage.setItem = write
  assert.deepEqual(h.engine.legacyRecoveryOffer('A'), { tasks: 0, notes: 1 })
  assert.deepEqual(h.engine.importData('A', 'legacy'), { tasks: 0, notes: 1 })
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
})

test('legacy recovery eligibility is scoped by destination and does not restore intentionally deleted copies', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  h.engine.importData('A', 'legacy')
  const copied = h.engine.read('tasks', 'A')[0]
  h.engine.save('tasks', 'A', [], [], [copied.id])
  assert.equal(h.engine.legacyRecoveryOffer('A'), null)
  h.switchTo('B')
  assert.deepEqual(h.engine.legacyRecoveryOffer('B'), { tasks: 1, notes: 0 })
})

test('malformed, non-array and duplicate legacy records are not offered as recoverable', () => {
  for (const value of ['{broken', '{}', JSON.stringify([task(), task()]), JSON.stringify([{ title: 'Missing ID' }])]) {
    const h = harness()
    h.storage.setItem('atuw_tasks', value)
    const before = new Map(h.state.storage)
    assert.equal(h.engine.legacyRecoveryOffer('A'), null)
    assert.deepEqual(h.state.storage, before)
  }
})

test('legacy visibility/recovery preserve source bytes, guest eligibility and destination completion history', () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([{ ...task('historical'), completed: true, targetDate: '2025-01-01' }]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  h.switchTo(null)
  h.engine.change('tasks', null, task('guest'))
  h.engine.change('notes', null, note('guest'))
  h.engine.change('completions', null, completion('guest'))
  h.switchTo('A')
  h.engine.change('completions', 'A', completion('existing'))
  const history = h.storage.getItem('atuw:v2:user:A:completions')
  const originals = ['atuw_tasks', 'atuw_neural_notes'].map(key => [key, h.storage.getItem(key)])
  const guest = h.engine.guestImportOffer('A')
  h.engine.legacyRecoveryOffer('A')
  h.engine.importData('A', 'legacy')
  assert.equal(h.storage.getItem('atuw:v2:user:A:completions'), history)
  for (const [key, value] of originals) assert.equal(h.storage.getItem(key), value)
  assert.deepEqual(h.engine.guestImportOffer('A'), guest)
  assert.equal(h.state.calls.length, 0)
})
