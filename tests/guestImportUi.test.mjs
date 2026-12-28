import { test } from 'node:test'
import { component } from './uiHarness.mjs'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { harness, task, note } from './dataHarness.mjs'
import { toHistory } from '../src/utils/dataModel.js'

test('rendered dialog shows destination account, eligible counts and explicit actions; absent offer renders nothing', async () => {
  let snapshot = { offer: { destination: 'returning@example.test', tasks: 2, notes: 3 }, busy: false, error: null }
  const Dialog = await component('src/components/settings/GuestImportDialog.jsx', {
    '../../utils/appData': { guestImportPrompt: {
      subscribe: () => () => {}, getSnapshot: () => snapshot, dismiss: () => {}, importGuest: () => {},
    } },
  })
  const markup = renderToStaticMarkup(createElement(Dialog))
  assert.match(markup, /returning@example.test/)
  assert.match(markup, /Tasks eligible<\/dt><dd[^>]*>2<\/dd>/)
  assert.match(markup, /Notes eligible<\/dt><dd[^>]*>3<\/dd>/)
  assert.match(markup, />Not now<\/button>/)
  assert.match(markup, />Import guest data<\/button>/)
  assert.match(markup, /Completion history and streaks will stay unchanged/)
  snapshot = null
  assert.equal(renderToStaticMarkup(createElement(Dialog)), '')
})

test('Settings retains the distinct guest import and unknown-ownership recovery labels', async () => {
  const Recovery = await component('src/components/settings/DataRecovery.jsx', {
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: 'A', assertCurrent: () => {} }) },
    '../../utils/appData': { dataEngine: { status: () => ({ errors: [], reset: null }), legacyRecoveryOffer: () => ({ tasks: 1, notes: 0 }) }, guestImportPrompt: {} },
  })
  const markup = renderToStaticMarkup(createElement(Recovery))
  assert.match(markup, /Data Recovery &amp; Import/)
  assert.match(markup, />Import guest data<\/button>/)
  assert.match(markup, />Recover older data<\/button>/)
  assert.match(markup, /Restore tasks and notes saved by a previous version of ATUW Planner\./)
})

test('Settings hides older recovery before data exists and after recovery, while guest import visibility stays unchanged', async () => {
  const h = harness()
  const Recovery = await component('src/components/settings/DataRecovery.jsx', {
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: h.engine.getOwner(), assertCurrent: () => {} }) },
    '../../utils/appData': { dataEngine: h.engine, guestImportPrompt: {} },
  })
  const render = () => renderToStaticMarkup(createElement(Recovery))
  const guestButton = markup => markup.match(/<button[^>]*>Import guest data<\/button>/)?.[0]
  const empty = render()
  assert.doesNotMatch(empty, />Recover older data<\/button>/)
  assert.doesNotMatch(empty, /Restore tasks and notes/)
  assert.ok(guestButton(empty), 'guest option remains present for the signed-in workspace even with no guest data')
  h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
  const eligible = render()
  assert.match(eligible, />Recover older data<\/button>/)
  assert.match(eligible, /Restore tasks and notes saved by a previous version of ATUW Planner\./)
  assert.equal(guestButton(eligible), guestButton(empty))
  h.engine.importData('A', 'legacy')
  const recovered = render()
  assert.doesNotMatch(recovered, />Recover older data<\/button>/)
  assert.doesNotMatch(recovered, /Restore tasks and notes/)
  assert.equal(guestButton(recovered), guestButton(empty))
  h.switchTo(null)
  assert.equal(guestButton(render()), undefined, 'existing signed-out guest-option visibility remains unchanged')
})

test('Settings guest action still opens the existing manual import flow without invoking older recovery', async () => {
  let openCount = 0, guardCount = 0
  const Recovery = await component('src/components/settings/DataRecovery.jsx', {
    react: { useState: () => ['', () => {}] },
    '../../hooks/useOwnedData': { useOwnedData: () => ({ ownerId: 'A', assertCurrent: () => { guardCount++ } }) },
    '../../utils/appData': { dataEngine: { status: () => ({ errors: [], reset: null }), legacyRecoveryOffer: () => null }, guestImportPrompt: { openManual: () => { openCount++; return true } } },
  })
  const buttons = []
  const visit = element => {
    if (!element || typeof element !== 'object') return
    if (element.type === 'button') buttons.push(element)
    for (const child of [element.props?.children].flat(Infinity)) visit(child)
  }
  visit(Recovery())
  const guest = buttons.find(button => button.props.children === 'Import guest data')
  assert.ok(guest)
  guest.props.onClick()
  assert.equal(guardCount, 1)
  assert.equal(openCount, 1)
  assert.equal(buttons.some(button => button.props.children === 'Recover older data'), false)
})

for (const source of ['guest', 'legacy']) test(`actual ContributionGrid output and streak remain exactly unchanged after importing historical ${source} tasks`, async () => {
  const Grid = await component('src/components/dashboard/ContributionGrid.jsx')
  const h = harness()
  const historical = { ...task('historical'), completed: true, targetDate: '2025-01-01', isRoutine: false }
  if (source === 'guest') {
    h.switchTo(null)
    h.engine.change('tasks', null, historical)
    h.engine.change('notes', null, note())
  } else {
    h.storage.setItem('atuw_tasks', JSON.stringify([historical]))
    h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  }
  h.switchTo('A')
  h.table('user_settings').set('A', { user_id: 'A', daily_history: {
    '2026-12-26': ['one'], '2026-12-27': ['two'], '2026-12-28': ['three'],
  } })
  await h.engine.initializeAccount('A')
  const NativeDate = Date
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : ['2026-12-28T12:00:00'])) }
    static now() { return new NativeDate('2026-12-28T12:00:00').getTime() }
  }
  try {
    const before = renderToStaticMarkup(createElement(Grid, { history: toHistory(h.engine.read('completions', 'A')) }))
    h.engine.importData('A', source)
    await h.engine.sync('tasks', 'A')
    const after = renderToStaticMarkup(createElement(Grid, { history: toHistory(h.engine.read('completions', 'A')) }))
    assert.equal(after, before)
    assert.match(after, /3 Day Streak/)
    assert.doesNotMatch(after, /2025<\/option>/)
  } finally { globalThis.Date = NativeDate }
})
