import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captureConfirmationScope, assertConfirmationScope } from '../src/utils/confirmationScope.js'
import { harness, task, note } from './dataHarness.mjs'

test('confirmation captures its exact account or guest workspace without performing any action', () => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  const before = new Map(h.state.storage)
  const scope = captureConfirmationScope(h.engine, 'A')
  assertConfirmationScope(h.engine, scope)
  assert.deepEqual(h.state.storage, before)
  h.switchTo(null)
  assertConfirmationScope(h.engine, captureConfirmationScope(h.engine, null))
  assert.equal(h.state.calls.length, 0)
})

test('stale confirmations cannot act after switching accounts, including switching away and back', () => {
  const h = harness()
  const scope = captureConfirmationScope(h.engine, 'A')
  h.switchTo('B')
  assert.throws(() => assertConfirmationScope(h.engine, scope), /Workspace changed/)
  h.switchTo('A')
  assert.throws(() => assertConfirmationScope(h.engine, scope), /Workspace changed/)
})

test('a reset epoch change invalidates an already-open destructive confirmation', async () => {
  const h = harness()
  const scope = captureConfirmationScope(h.engine, 'A')
  await h.engine.reset('A', true)
  assert.throws(() => assertConfirmationScope(h.engine, scope), /Workspace changed/)
})

test('new confirmations permit retrying an incomplete reset while ordinary edits remain blocked', async () => {
  const h = harness()
  h.engine.change('notes', 'A', note())
  h.state.failures.set('delete:neural_notes', { remaining: 1, status: 403 })
  await assert.rejects(h.engine.reset('A'), /Reset incomplete/)
  const scope = captureConfirmationScope(h.engine, 'A')
  assertConfirmationScope(h.engine, scope)
  assert.throws(() => h.engine.change('notes', 'A', note()), /Reset pending/)
  await h.engine.reset('A')
  assert.deepEqual(h.engine.read('notes', 'A'), [])
})

test('unresolved authentication and mismatched workspace identities cannot open a confirmation', () => {
  const h = harness()
  assert.throws(() => captureConfirmationScope(h.engine, 'B'), /Workspace changed/)
  h.engine.setOwner(undefined)
  assert.throws(() => captureConfirmationScope(h.engine, undefined), /Workspace changed/)
})
