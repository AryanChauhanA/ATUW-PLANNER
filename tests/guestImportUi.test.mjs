import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { harness, task, note } from './dataHarness.mjs'
import { toHistory } from '../src/utils/dataModel.js'

let serial = 0
// Transform JSX in memory and replace all app services before evaluating it.
// No production client, browser, credentials, or emitted build files are involved.
async function component(path, mocks = {}) {
  const mockKey = `__guestImportUiMocks${++serial}`
  globalThis[mockKey] = mocks
  let source = await readFile(new URL(`../${path}`, import.meta.url), 'utf8')
  source = source.replace(/import (.+?) from ['"](.+?)['"]/g, (_line, binding, specifier) => {
    if (Object.hasOwn(mocks, specifier)) return `const ${binding} = globalThis[${JSON.stringify(mockKey)}][${JSON.stringify(specifier)}]`
    if (specifier.startsWith('.')) throw new Error(`Unmocked app dependency: ${specifier}`)
    return `import ${binding} from ${JSON.stringify(import.meta.resolve(specifier))}`
  })
  const transformed = await transformWithOxc(source, path, { jsx: { runtime: 'automatic' } })
  const code = transformed.code.replaceAll('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')))
  try { return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default }
  finally { delete globalThis[mockKey] }
}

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
    '../../utils/appData': { dataEngine: { status: () => ({ errors: [], reset: null }) }, guestImportPrompt: {} },
  })
  const markup = renderToStaticMarkup(createElement(Recovery))
  assert.match(markup, /Data Recovery &amp; Import/)
  assert.match(markup, />Import guest data<\/button>/)
  assert.match(markup, />Recover older data<\/button>/)
  assert.match(markup, /unknown ownership/)
})

test('actual ContributionGrid output and streak remain exactly unchanged after importing historical guest tasks', async () => {
  const Grid = await component('src/components/dashboard/ContributionGrid.jsx')
  const h = harness()
  h.switchTo(null)
  h.engine.change('tasks', null, { ...task('historical'), completed: true, targetDate: '2025-01-01', isRoutine: false })
  h.engine.change('notes', null, note())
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
    h.engine.importData('A', 'guest')
    await h.engine.sync('tasks', 'A')
    const after = renderToStaticMarkup(createElement(Grid, { history: toHistory(h.engine.read('completions', 'A')) }))
    assert.equal(after, before)
    assert.match(after, /3 Day Streak/)
    assert.doesNotMatch(after, /2025<\/option>/)
  } finally { globalThis.Date = NativeDate }
})
