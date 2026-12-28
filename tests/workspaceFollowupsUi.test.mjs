import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { component } from './uiHarness.mjs'
import { harness, task, note } from './dataHarness.mjs'

test('recovery dialog shows current eligible/unimported counts, including after a partial copy', async () => {
  const h = harness()
  h.storage.setItem('atuw_tasks', JSON.stringify([task('t1'), task('t2'), task('t3')]))
  h.storage.setItem('atuw_neural_notes', JSON.stringify([note('n1'), note('n2')]))
  let cursor = 0
  const state = [], Dialog = () => null
  const Recovery = await component('src/components/settings/DataRecovery.jsx', {
    react: { useState: initial => { const index = cursor++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = value }] } },
    '../common/ConfirmationDialog': Dialog,
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: 'A', assertCurrent: () => h.engine.assertOwner('A') }) },
    '../../utils/appData': { dataEngine: h.engine, guestImportPrompt: {} },
  })
  const visit = value => !value || typeof value !== 'object' ? [] : [value, ...[value.props?.children].flat(Infinity).flatMap(visit)]
  const render = () => { cursor = 0; return visit(Recovery()) }
  render().find(n=>n.type==='button' && n.props.children==='Recover older data').props.onClick()
  assert.deepEqual(render().find(n=>n.type===Dialog).props.counts, { tasks: 3, notes: 2 })
  const write = h.storage.setItem
  h.storage.setItem = (key, value) => { if (key === 'atuw:v2:user:A:notes') throw new Error('Disposable failure'); write(key, value) }
  assert.throws(()=>render().find(n=>n.type===Dialog).props.onConfirm(), /Import could not finish/)
  h.storage.setItem = write
  assert.deepEqual(render().find(n=>n.type===Dialog).props.counts, { tasks: 0, notes: 2 })
  assert.equal(h.engine.read('completions', 'A').length, 0)
})

test('shared recovery count markup matches the guest import labels and includes zero counts', async () => {
  const Dialog = await component('src/components/common/ConfirmationDialog.jsx')
  const html = renderToStaticMarkup(createElement(Dialog, { title: 'Recover older data', description: 'Originals preserved', confirmLabel: 'Recover older data', counts: { tasks: 0, notes: 2 } }))
  assert.match(html, /Tasks eligible<\/dt><dd[^>]*>0<\/dd>/)
  assert.match(html, /Notes eligible<\/dt><dd[^>]*>2<\/dd>/)
})

test('persistent notes and greeting drafts remount with distinct account-bound provider keys', async () => {
  const h = harness()
  const Provider = await component('src/contexts/SettingsContext.jsx', {
    react: { createContext: () => ({ Provider: 'isolated-provider' }), useContext() {}, useEffect() {} },
    '../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: h.engine.getOwner(), items: h.engine.getOwner() === undefined ? [] : h.engine.read('settings', h.engine.getOwner()), ready: h.engine.getOwner() !== undefined }) },
    '../utils/dataModel': await import('../src/utils/dataModel.js'),
    '../utils/greetingName': await import('../src/utils/greetingName.js'),
    '../utils/appData': { dataEngine: h.engine },
    '../components/settings/DataStatus': () => null,
    '../components/settings/GuestImportDialog': () => null,
    '../components/settings/GuestNameDialog': () => null,
  }, 'SettingsProvider')
  const keys = []
  for (const id of ['A', 'B', null, 'guest', undefined]) {
    h.switchTo(id)
    if (id !== undefined) h.engine.change('settings', id, { id: 'displayName', value: `Name ${id}` })
    const tree = Provider({ children: 'Persistent Notes instance' })
    keys.push(tree.key)
    assert.equal(tree.props.value.greetingName, id === undefined ? '' : `Name ${id}`)
  }
  assert.equal(new Set(keys).size, keys.length, 'a key change forces React to discard the former account editor/draft tree')
})
