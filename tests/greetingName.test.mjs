import { test } from 'node:test'
import assert from 'node:assert/strict'
import { greetingName } from '../src/utils/greetingName.js'
import { createGuestNameCarry } from '../src/utils/guestNameCarry.js'
import { harness } from './dataHarness.mjs'
import { memory } from './leaseHarness.mjs'
import { toSettings } from '../src/utils/dataModel.js'
import { component } from './uiHarness.mjs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

function setup(t, options) {
  const h = harness(options), session = memory(), carry = createGuestNameCarry(h.engine, session)
  carry.start(); t.after(carry.dispose)
  h.switchTo(null)
  h.engine.change('settings', null, { id: 'displayName', value: 'Chosen guest' })
  const account = async (id = 'A') => {
    h.switchTo(id)
    h.engine.setOwner(id, { email: `${id}@example.test`, user_metadata: { full_name: `Google ${id}` } })
    return h.engine.initializeAccount(id)
  }
  return { ...h, session, carry, account }
}

test('greeting priority is custom account, accepted guest carry, then current Google identity; guest flow stays independent', () => {
  assert.equal(greetingName('A', { displayName: 'Custom', carriedGuestName: 'Guest' }, 'Google'), 'Custom')
  assert.equal(greetingName('A', { displayName: ' ', carriedGuestName: 'Guest' }, 'Google'), 'Guest')
  assert.equal(greetingName('A', {}, ' Google '), 'Google')
  assert.equal(greetingName(null, { displayName: 'Chosen', carriedGuestName: 'Account' }, 'Google A'), 'Chosen')
  assert.equal(greetingName(null, {}, 'Google A'), '')
  assert.equal(greetingName(undefined, { displayName: 'Old A' }, 'Google A'), '')
})

test('identity updates are account-scoped, including token metadata updates and sign-out', () => {
  const h = harness()
  h.engine.setOwner('A', { user_metadata: { full_name: 'Google A' } })
  const auth = h.engine.getAuthVersion(), version = h.engine.getVersion()
  h.engine.setOwner('A', { user_metadata: { full_name: 'Updated A' } })
  assert.equal(h.engine.getAuthVersion(), auth)
  assert.ok(h.engine.getVersion() > version)
  assert.equal(h.engine.getAccountName(), 'Updated A')
  h.switchTo('B'); assert.equal(h.engine.getAccountName(), '')
  h.engine.setOwner('B', { user_metadata: { name: 'Google B' } })
  assert.equal(h.engine.getAccountName(), 'Google B')
  h.switchTo(null); assert.equal(h.engine.getAccountName(), '')
})

test('ordinary account restoration never offers a shared guest name without an explicit sign-in intent', async t => {
  const h = setup(t)
  await h.account()
  assert.equal(h.carry.getSnapshot(), null)
  assert.equal(greetingName('A', toSettings(h.engine.read('settings', 'A')), h.engine.getAccountName()), 'Google A')
})

test('name offer waits for initialization and explicit acceptance; originals/history stay unchanged', async t => {
  const h = setup(t)
  h.carry.prepare()
  const guest = h.storage.getItem('atuw:v2:guest:settings')
  h.switchTo('A')
  assert.equal(h.carry.getSnapshot(), null)
  await h.account()
  const beforeHistory = h.storage.getItem('atuw:v2:user:A:completions')
  const offer = h.carry.getSnapshot()
  assert.equal(offer.name, 'Chosen guest')
  assert.equal(offer.destination, 'A@example.test')
  assert.equal(toSettings(h.engine.read('settings', 'A')).carriedGuestName, undefined)
  h.carry.accept(offer)
  await h.engine.sync('settings', 'A')
  assert.equal(h.carry.getSnapshot(), null)
  assert.equal(greetingName('A', toSettings(h.engine.read('settings', 'A')), 'Google A'), 'Chosen guest')
  assert.equal(h.storage.getItem('atuw:v2:guest:settings'), guest)
  assert.equal(h.storage.getItem('atuw:v2:user:A:completions'), beforeHistory)
  h.engine.change('settings', 'A', { id: 'displayName', value: 'Settings rename' })
  assert.equal(greetingName('A', toSettings(h.engine.read('settings', 'A')), 'Google A'), 'Settings rename')
})

test('declining preserves Google fallback and does not repeatedly prompt on refresh', async t => {
  const h = setup(t); h.carry.prepare(); await h.account()
  h.carry.dismiss(h.carry.getSnapshot())
  await h.account()
  assert.equal(h.carry.getSnapshot(), null)
  assert.equal(greetingName('A', toSettings(h.engine.read('settings', 'A')), h.engine.getAccountName()), 'Google A')
})

test('a delayed failure from an older sign-in cannot cancel a newer name choice', async t => {
  const h = setup(t)
  const first = h.carry.prepare()
  h.engine.change('settings', null, { id: 'displayName', value: 'New guest choice' })
  h.carry.prepare()
  h.carry.cancel(first)
  await h.account()
  assert.equal(h.carry.getSnapshot().name, 'New guest choice')
})

for (const field of ['displayName', 'carriedGuestName']) test(`existing ${field} wins without a carry prompt or overwrite`, async t => {
  const h = setup(t); h.carry.prepare()
  h.table('user_settings').set('A', { user_id: 'A', settings: { [field]: 'Saved A' } })
  await h.account()
  assert.equal(h.carry.getSnapshot(), null)
  assert.equal(toSettings(h.engine.read('settings', 'A'))[field], 'Saved A')
})

test('account switch rejects a stale name confirmation and cannot leak A into B or guest', async t => {
  const h = setup(t); h.carry.prepare(); await h.account()
  const offer = h.carry.getSnapshot()
  await h.account('B')
  const before = new Map(h.state.storage)
  assert.throws(() => h.carry.accept(offer), /changed/)
  assert.deepEqual(h.state.storage, before)
  assert.equal(greetingName('B', toSettings(h.engine.read('settings', 'B')), h.engine.getAccountName()), 'Google B')
  h.switchTo(null)
  assert.equal(greetingName(null, toSettings(h.engine.read('settings', null)), h.engine.getAccountName()), 'Chosen guest')
})

for (const target of ['A', null]) test(`reset of ${target || 'guest'} invalidates the pending name confirmation`, async t => {
  const h = setup(t); h.carry.prepare(); await h.account()
  const offer = h.carry.getSnapshot()
  h.switchTo(target)
  await h.engine.reset(target)
  if (!target) await h.account()
  assert.equal(h.carry.getSnapshot(), null)
  assert.throws(() => h.carry.accept(offer), /changed/)
})

test('name dialog defers to the existing guest import dialog and exposes an explicit choice', async () => {
  let importing = null
  const offer = { name: 'Chosen guest', destination: 'A@example.test' }
  const Dialog = await component('src/components/settings/GuestNameDialog.jsx', {
    '../../utils/appData': {
      guestNameCarry: { subscribe: () => () => {}, getSnapshot: () => offer },
      guestImportPrompt: { subscribe: () => () => {}, getSnapshot: () => importing },
    },
  })
  const html = renderToStaticMarkup(createElement(Dialog))
  assert.match(html, /Use my guest name for this account\?/)
  assert.match(html, /Chosen guest/)
  assert.match(html, /A@example.test/)
  assert.match(html, /Use guest name/)
  assert.match(html, /Cancel/)
  importing = { busy: true }
  assert.equal(renderToStaticMarkup(createElement(Dialog)), '')
})

test('welcome prompt appears only when the resolved name is absent', async () => {
  let name = 'Google A', nameReady = true
  const Header = await component('src/components/dashboard/WelcomeHeader.jsx', {
    '../../assets/logo.svg': '/isolated-logo.svg',
    '../../contexts/SettingsContext': { useSettings: () => ({ displayName: '', greetingName: name, nameReady, setDisplayName() {} }) },
  })
  const render = () => renderToStaticMarkup(createElement(Header, { user: { id: 'A' } }))
  assert.match(render(), /Google A/)
  assert.doesNotMatch(render(), /What is your name/)
  name = ''
  nameReady = false
  assert.doesNotMatch(render(), /What is your name/)
  nameReady = true
  assert.match(render(), /What is your name/)
})
