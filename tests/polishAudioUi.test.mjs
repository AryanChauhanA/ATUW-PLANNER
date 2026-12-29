import { test } from 'node:test'
import assert from 'node:assert/strict'
import { component } from './uiHarness.mjs'
import { harness } from './dataHarness.mjs'

const nodes = value => !value || typeof value !== 'object' ? [] : [value, ...[value.props?.children].flat(Infinity).flatMap(nodes)]

for (const enabled of [true, false]) test(`confirmation opening sounds respect audio=${enabled} without playing on cancellation`, async () => {
  const h = harness(), state = []
  let cursor = 0, warning = 0, create = 0
  const Dialog = () => null
  const mocks = {
    react: { useState: initial => { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = value }] } },
    '../../contexts/SettingsContext': { useSettings: () => ({ audioChimes: enabled }) },
    '../../utils/audio': { playWarning: () => warning++, playCreate: () => create++ },
    '../../utils/appData': { dataEngine: h.engine, guestImportPrompt: {} },
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: 'A', assertCurrent() {} }) },
    '../../utils/taskStore': { clearTasks() { throw new Error('Cancellation must not clear') } },
    '../common/ConfirmationDialog': Dialog,
  }
  for (const name of ['DangerZone', 'DataRecovery']) {
    state.length = 0
    if (name === 'DataRecovery') h.storage.setItem('atuw_neural_notes', JSON.stringify([{ id: 'old', title: 'Archived', parentId: null }]))
    const View = await component(`src/components/settings/${name}.jsx`, mocks)
    const render = () => { cursor = 0; return nodes(View()) }
    const labels = name === 'DangerZone' ? ['Clear Schedule', 'Factory Reset Data'] : ['Recover older data']
    for (const label of labels) for (let repeat = 0; repeat < 2; repeat++) {
      const button = render().find(n => n.type === 'button' && [n.props.children].flat().includes(label))
      button.props.onClick()
      render().find(n => n.type === Dialog).props.onCancel()
      assert.equal(render().some(n => n.type === Dialog), false)
    }
  }
  assert.equal(warning, enabled ? 4 : 0)
  assert.equal(create, enabled ? 2 : 0)
})

test('guest import chimes once per actual opening, not updates, repeat effects or audio toggles', async () => {
  let effects = [], calls = 0, enabled = true
  let prompt = { offer: { destination: 'isolated@example.test', tasks: 1, notes: 2 } }
  const node = { open: false, showModal() { this.open = true }, close() { this.open = false } }
  const View = await component('src/components/settings/GuestImportDialog.jsx', {
    react: { useEffect: fn => effects.push(fn), useRef: () => ({ current: node }), useSyncExternalStore: () => prompt },
    '../../contexts/SettingsContext': { useSettings: () => ({ audioChimes: enabled }) },
    '../../utils/audio': { playCreate: () => calls++ },
    '../../utils/appData': { guestImportPrompt: {} },
  })
  const render = () => { effects = []; View(); effects.forEach(effect => effect()) }
  render(); render()
  prompt = { ...prompt, busy: true }; render()
  assert.equal(calls, 1)
  prompt = null; render()
  prompt = { offer: {} }; enabled = false; render()
  enabled = true; render()
  assert.equal(calls, 1)
  prompt = null; render()
  prompt = { offer: {} }; render()
  assert.equal(calls, 2)
})
