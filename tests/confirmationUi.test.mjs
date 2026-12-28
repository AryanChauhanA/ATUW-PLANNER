import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { component } from './uiHarness.mjs'
import { harness, task } from './dataHarness.mjs'

function controls(element) {
  const nodes = []
  const visit = value => {
    if (!value || typeof value !== 'object') return
    nodes.push(value)
    for (const child of [value.props?.children].flat(Infinity)) visit(child)
  }
  visit(element)
  return nodes
}
async function danger(h) {
  const states = []
  let cursor = 0, clears = 0
  const Dialog = () => null
  const Zone = await component('src/components/settings/DangerZone.jsx', {
    react: { useState: initial => { const index = cursor++; if (!(index in states)) states[index] = initial; return [states[index], value => { states[index] = value }] } },
    '../common/ConfirmationDialog': Dialog,
    '../../utils/appData': { dataEngine: h.engine },
    '../../utils/taskStore': { clearTasks: id => { clears++; return h.engine.reset(id, true) } },
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: h.engine.getOwner() }) },
  })
  const render = () => { cursor = 0; return controls(Zone()) }
  return {
    request: label => render().find(n => n.type === 'button' && [n.props.children].flat().includes(label)).props.onClick(),
    dialog: () => render().find(n => n.type === Dialog)?.props,
    clears: () => clears,
  }
}

test('shared dialog labels its description, initially exposes Cancel and makes destructive actions distinct', async () => {
  const Dialog = await component('src/components/common/ConfirmationDialog.jsx')
  for (const destructive of [true, false]) {
    const html = renderToStaticMarkup(createElement(Dialog, { title: 'Title', description: 'Preserved warning', confirmLabel: 'Proceed', destructive, onConfirm() {}, onCancel() {} }))
    assert.match(html, /aria-labelledby=/)
    assert.match(html, /aria-describedby=/)
    assert.match(html, /Preserved warning/)
    assert.match(html, /type="button"[^>]*>Cancel/)
    assert.match(html, /type="submit"[^>]*>Proceed/)
    assert.equal(html.includes('bg-red-600'), destructive)
  }
})

for (const owner of [null, 'A']) test(`destructive confirmations capture ${owner || 'guest'} scope and cancellation performs no work`, async () => {
  const h = harness()
  h.switchTo(owner)
  h.engine.change('tasks', owner, task())
  const ui = await danger(h)
  const before = new Map(h.state.storage)
  for (const label of ['Clear Schedule', 'Factory Reset Data']) {
    ui.request(label)
    const dialog = ui.dialog()
    assert.equal(dialog.confirmLabel, label)
    assert.equal(dialog.destructive, true)
    assert.match(dialog.description, label === 'Clear Schedule' ? /settings and neural notes will be safe/ : /Other accounts.*preserved.*synchronization stays paused/)
    if (label !== 'Clear Schedule') assert.equal(dialog.description.includes('this guest workspace'), owner === null)
    dialog.onCancel()
    assert.equal(ui.dialog(), undefined)
  }
  assert.deepEqual(h.state.storage, before)
  assert.equal(ui.clears(), 0)
  assert.equal(h.state.calls.length, 0)
})

for (const label of ['Clear Schedule', 'Factory Reset Data']) test(`${label} rejects a stale confirmation after switching accounts without calling the action`, async t => {
  const h = harness()
  const ui = await danger(h)
  ui.request(label)
  h.switchTo('B')
  t.mock.method(console, 'error', () => {})
  await assert.rejects(ui.dialog().onConfirm(), /Workspace changed/)
  assert.equal(ui.clears(), 0)
  assert.equal(h.state.calls.length, 0)
})

test('failed cloud reset stays in the dialog, preserves data, and a fresh confirmation can retry', async t => {
  const h = harness()
  h.engine.change('tasks', 'A', task())
  h.state.failures.set('delete:neural_notes', { remaining: 1, status: 403 })
  const ui = await danger(h)
  ui.request('Factory Reset Data')
  t.mock.method(console, 'error', () => {})
  await assert.rejects(ui.dialog().onConfirm(), /Reset incomplete/)
  assert.ok(ui.dialog())
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  assert.ok(h.engine.status('A').reset)
  ui.dialog().onCancel()
  ui.request('Factory Reset Data')
  const previousWindow = globalThis.window
  globalThis.window = { location: { href: '' } }
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow })
  await ui.dialog().onConfirm()
  assert.equal(h.engine.status('A').reset, null)
  assert.equal(h.engine.read('tasks', 'A').length, 0)
  assert.equal(globalThis.window.location.href, '/')
})

for (const change of ['account switch', 'lost write ownership']) test(`older recovery confirmation rejects ${change} and preserves originals`, async () => {
  let writable = true, cursor = 0
  const h = harness({ writeAccess: () => writable })
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  const states = [], Dialog = () => null
  const Recovery = await component('src/components/settings/DataRecovery.jsx', {
    react: { useState: initial => { const index = cursor++; if (!(index in states)) states[index] = initial; return [states[index], value => { states[index] = value }] } },
    '../common/ConfirmationDialog': Dialog,
    '../../utils/appData': { dataEngine: h.engine, guestImportPrompt: {} },
    '../../hooks/useOwnedData': { useOwnedData: () => {
      const owner = h.engine.getOwner(), auth = h.engine.getAuthVersion(), epoch = h.engine.getEpoch(owner)
      return { ownerId: owner, assertCurrent: () => h.engine.assertOwner(owner, { auth, epoch }) }
    } },
  })
  const render = () => { cursor = 0; return controls(Recovery()) }
  render().find(n => n.type === 'button' && n.props.children === 'Recover older data').props.onClick()
  const dialog = render().find(n => n.type === Dialog).props
  if (change === 'account switch') h.switchTo('B')
  else writable = false
  const before = new Map(h.state.storage)
  assert.throws(dialog.onConfirm, /Workspace changed|read-only/)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.state.calls.length, 0)
})
