import { test } from 'node:test'
import assert from 'node:assert/strict'
import { component } from './uiHarness.mjs'
import { harness } from './dataHarness.mjs'

async function ui(h, requestHandoff) {
  let cursor = 0
  const state = [], Dialog = () => null
  const Status = await component('src/components/settings/DataStatus.jsx', {
    react: {
      useSyncExternalStore() {},
      useState: initial => { const index = cursor++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = value }] },
    },
    '../common/ConfirmationDialog': Dialog,
    '../../utils/appData': { dataEngine: h.engine, workspaceAccess: { status: () => ({ reason: 'other-tab', canRequest: true, communication: true }), requestHandoff } },
  })
  const nodes = value => {
    if (!value || typeof value !== 'object') return []
    return [value, ...[value.props?.children].flat(Infinity).flatMap(nodes)]
  }
  const render = () => { cursor = 0; const child = Status(); return nodes(child.type(child.props)) }
  return {
    open: () => render().find(node=>node.type==='button').props.onClick(),
    dialog: () => render().find(node=>node.type===Dialog)?.props,
    key: () => Status().key,
  }
}

test('handoff dialog preserves its warning and cancellation makes no request', async () => {
  const h = harness({ writeAccess: () => false })
  let calls = 0
  const status = await ui(h, () => { calls++; return { ok: true } })
  status.open()
  assert.equal(status.dialog().title, 'Edit in this tab?')
  assert.equal(status.dialog().confirmLabel, 'Switch editing here')
  assert.equal(status.dialog().description, 'Switch editing to this tab. Your other tab will stay open in view-only mode, and your saved changes will be preserved. Any unfinished drafts will stay in their original tab.')
  assert.equal(status.dialog().destructive, undefined)
  status.dialog().onCancel()
  assert.equal(status.dialog(), undefined)
  assert.equal(calls, 0)
})

test('confirmation captures account/auth/reset scope and cannot request for a switched workspace', async () => {
  const h = harness({ writeAccess: () => false })
  let calls = 0
  const status = await ui(h, () => { calls++; return { ok: true } })
  status.open()
  const dialog = status.dialog()
  const beforeKey = status.key()
  h.switchTo('B')
  assert.notEqual(status.key(), beforeKey, 'actual React account transition remounts and closes the prompt')
  await assert.rejects(dialog.onConfirm(), /Workspace changed/)
  assert.equal(calls, 0)
})

test('timeout/failure stays explicit and confirmation passes only the captured owner ticket', async () => {
  const h = harness({ writeAccess: () => false })
  const calls = []
  const status = await ui(h, (...args) => { calls.push(args); return { ok: false, error: 'The writer is unresponsive. No lock was bypassed.' } })
  status.open()
  await assert.rejects(status.dialog().onConfirm(), /unresponsive.*No lock was bypassed/)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['A', h.engine.getAuthVersion(), h.engine.getEpoch('A')])
  assert.ok(status.dialog())
})
