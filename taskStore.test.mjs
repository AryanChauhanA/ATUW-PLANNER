import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness, task } from './tests/dataHarness.mjs'

test('offline task edits and deletes survive restart until reconnect', async () => {
  const h = harness()
  h.state.online = false
  h.engine.change('tasks', 'A', task())
  assert.equal((await h.engine.sync('tasks', 'A')).ok, false)
  const engine = h.restart()
  assert.equal(engine.read('tasks', 'A')[0].title, 'Task')
  h.state.online = true
  assert.equal((await engine.refresh('tasks', 'A')).ok, true)
  assert.equal(h.table('tasks').get('t1').metadata.title, 'Task')
  h.state.online = false
  engine.save('tasks', 'A', [], [], ['t1'])
  await engine.sync('tasks', 'A')
  h.state.online = true
  await engine.refresh('tasks', 'A')
  assert.equal(h.table('tasks').has('t1'), false)
  assert.deepEqual(engine.read('tasks', 'A'), [])
})

test('account switch ignores stale task pull and does not block the next account', async () => {
  const h = harness()
  h.table('tasks').set('a', { id: 'a', user_id: 'A', metadata: { title: 'A' } })
  h.table('tasks').set('b', { id: 'b', user_id: 'B', metadata: { title: 'B' } })
  const gate = h.pause('select', 'tasks')
  const old = h.engine.load('tasks', 'A')
  await gate.entered
  h.switchTo('B')
  h.state.waits.delete('select:tasks')
  assert.equal((await h.engine.load('tasks', 'B')).ok, true)
  assert.equal(h.engine.read('tasks', 'B')[0].title, 'B')
  gate.release()
  assert.equal((await old).ok, false)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
})
