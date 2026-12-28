import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGuestImportPrompt } from '../src/utils/guestImportPrompt.js'
import { harness, note, task, completion } from './dataHarness.mjs'
import { toHistory } from '../src/utils/dataModel.js'

function sessionStore() {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
}

function setup({ tasks = [task()], notes = [note()] } = {}) {
  const h = harness()
  h.switchTo(null)
  tasks.forEach(item => h.engine.change('tasks', null, item))
  notes.forEach(item => h.engine.change('notes', null, item))
  h.switchTo('A')
  h.engine.setOwner('A', { email: 'returning@example.test' })
  const session = sessionStore()
  const prompt = createGuestImportPrompt(h.engine, session)
  prompt.start()
  return { ...h, prompt, session }
}

test('sign-in waits for successful initialization, then offers counts and the returning destination account without importing', async () => {
  const h = setup({ tasks: [task('t1'), task('t2')], notes: [note()] })
  h.table('user_settings').set('A', { user_id: 'A', settings: { displayName: 'Returning user' } })
  const gate = h.pause('select', 'tasks')
  const initialization = h.engine.initializeAccount('A')
  await gate.entered
  assert.equal(h.prompt.getSnapshot(), null)
  gate.release()
  assert.equal((await initialization).ok, true)
  const { offer } = h.prompt.getSnapshot()
  assert.equal(offer.destination, 'returning@example.test')
  assert.equal(offer.tasks, 2)
  assert.equal(offer.notes, 1)
  assert.equal(h.engine.read('tasks', 'A').length, 0)
  assert.equal(h.engine.read('notes', 'A').length, 0)
  assert.equal(h.state.calls.some(call => call.op === 'upsert'), false)
})

test('failed/offline initialization never opens the prompt; successful reconnect can open it', async () => {
  const h = setup()
  h.state.online = false
  assert.equal((await h.engine.initializeAccount('A')).ok, false)
  assert.equal(h.prompt.getSnapshot(), null)
  h.state.online = true
  await h.engine.initializeAccount('A')
  assert.ok(h.prompt.getSnapshot())
})

test('signed-out and unresolved accounts never receive an automatic or manual guest offer', async () => {
  const h = setup()
  h.switchTo(null)
  await h.engine.initializeAccount(null)
  h.prompt.start()
  assert.equal(h.prompt.getSnapshot(), null)
  assert.throws(() => h.prompt.openManual(), /Sign in/)
  h.engine.setOwner(undefined)
  h.prompt.start()
  assert.equal(h.prompt.getSnapshot(), null)
})

for (const variant of ['empty', 'legacy only', 'guest history only', 'already imported']) test(`no prompt for ${variant} data`, async () => {
  const h = setup({ tasks: [], notes: [] })
  if (variant === 'legacy only') {
    h.storage.setItem('atuw_tasks', JSON.stringify([task()]))
    h.storage.setItem('atuw_neural_notes', JSON.stringify([note()]))
  }
  if (variant === 'guest history only') {
    h.switchTo(null)
    h.engine.change('completions', null, completion('guest'))
    h.switchTo('A')
  }
  if (variant === 'already imported') {
    h.switchTo(null)
    h.engine.change('tasks', null, task())
    h.engine.change('notes', null, note())
    h.switchTo('A')
    h.engine.importData('A', 'guest')
  }
  await h.engine.initializeAccount('A')
  assert.equal(h.prompt.getSnapshot(), null)
})

for (const kind of ['tasks', 'notes']) test(`offers ${kind}-only guest data with accurate zero counts`, async () => {
  const h = setup(kind === 'tasks' ? { notes: [] } : { tasks: [] })
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  assert.equal(offer.tasks, kind === 'tasks' ? 1 : 0)
  assert.equal(offer.notes, kind === 'notes' ? 1 : 0)
})

test('Not now persists per-account dismissal across sessions without importing or deleting anything', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const before = JSON.stringify(h.engine.read('tasks', null))
  assert.equal(h.prompt.dismiss(h.prompt.getSnapshot().offer), true)
  assert.equal(h.prompt.getSnapshot(), null)
  assert.equal(JSON.stringify(h.engine.read('tasks', null)), before)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
  h.prompt.dispose()
  const restarted = h.restart()
  const next = createGuestImportPrompt(restarted, sessionStore())
  await restarted.initializeAccount('A')
  next.start()
  assert.equal(next.getSnapshot(), null)
})

test('dismissal belongs to its account; B can see the same guest data but returning A is not prompted again', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  h.prompt.dismiss(h.prompt.getSnapshot().offer)
  h.switchTo('B')
  h.engine.setOwner('B', { email: 'b@example.test' })
  await h.engine.initializeAccount('B')
  assert.equal(h.prompt.getSnapshot().offer.destination, 'b@example.test')
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  assert.equal(h.prompt.getSnapshot(), null)
})

test('new guest records prompt returning users again with all still-eligible counts', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  h.prompt.dismiss(h.prompt.getSnapshot().offer)
  h.switchTo(null)
  h.engine.change('tasks', null, task('new'))
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  assert.equal(h.prompt.getSnapshot().offer.tasks, 2)
  assert.equal(h.prompt.getSnapshot().offer.notes, 1)
})

test('deleting guest data or changing destination settings does not make dismissed records new again', async () => {
  const h = setup({ tasks: [task('one'), task('two')] })
  await h.engine.initializeAccount('A')
  h.prompt.dismiss(h.prompt.getSnapshot().offer)
  h.switchTo(null)
  h.engine.save('tasks', null, [task('one')], [], ['two'])
  h.switchTo('A')
  h.engine.change('settings', 'A', { id: 'displayName', value: 'Renamed' })
  await h.engine.initializeAccount('A')
  assert.equal(h.prompt.getSnapshot(), null)
})

test('a new version of unimported guest data can prompt again, but an already imported ID is not copied again', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  h.prompt.dismiss(h.prompt.getSnapshot().offer)
  h.switchTo(null)
  h.engine.change('notes', null, note('n1', 'new content'))
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  const offered = h.prompt.getSnapshot().offer
  assert.equal(offered.notes, 1)
  h.prompt.importGuest(offered)
  await h.engine.sync('notes', 'A')
  h.switchTo(null)
  h.engine.change('notes', null, note('n1', 'later edit'))
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  assert.equal(h.prompt.getSnapshot(), null)
  assert.equal(h.engine.read('notes', 'A').length, 1)
  assert.equal(h.engine.read('notes', 'A')[0].content, 'new content')
})

test('repeated refreshes, token events and component/controller remounts do not repeat a shown offer in the tab session', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  assert.ok(h.prompt.getSnapshot())
  h.prompt.dispose() // Simulate remount/reload without a persistent dismissal.
  const replacement = createGuestImportPrompt(h.engine, h.session)
  replacement.start()
  h.engine.setOwner('A', { email: 'returning@example.test' })
  await h.engine.initializeAccount('A')
  h.engine.notifyExternal()
  assert.equal(replacement.getSnapshot(), null)
})

test('manual import remains available after dismissal and uses the same account and eligible counts', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  h.prompt.dismiss(h.prompt.getSnapshot().offer)
  assert.equal(h.prompt.openManual(), true)
  const view = h.prompt.getSnapshot()
  assert.equal(view.mode, 'manual')
  assert.equal(view.offer.tasks, 1)
  assert.deepEqual(h.prompt.importGuest(view.offer), { tasks: 1, notes: 1 })
  await h.engine.sync('notes', 'A')
  assert.equal(h.prompt.openManual(), false)
  assert.deepEqual(h.engine.importData('A', 'guest'), { tasks: 0, notes: 0 })
})

test('import preserves originals and destination history/streak inputs byte-for-byte, never copying guest completion credit', async () => {
  const h = setup({ tasks: [{ ...task('historical'), completed: true, isRoutine: false, targetDate: '2025-01-01' }] })
  h.switchTo(null)
  h.engine.change('completions', null, completion('historical'))
  h.switchTo('A')
  h.table('user_settings').set('A', { user_id: 'A', settings: { displayName: 'A' }, daily_history: {
    '2026-12-26': ['previous'], '2026-12-27': ['historical'], '2026-12-28': ['today'],
  } })
  await h.engine.initializeAccount('A')
  const historyKey = 'atuw:v2:user:A:completions'
  const accountHistory = h.storage.getItem(historyKey)
  const profile = JSON.stringify(h.table('user_settings').get('A'))
  const streakInputs = JSON.stringify(toHistory(h.engine.read('completions', 'A')))
  const guestEntries = [...h.state.storage].filter(([key]) => key.startsWith('atuw:v2:guest:'))
  const calls = h.state.calls.length
  const offer = h.prompt.getSnapshot().offer
  assert.deepEqual(h.prompt.importGuest(offer), { tasks: 1, notes: 1 })
  await h.engine.sync('tasks', 'A')
  await h.engine.sync('notes', 'A')
  const imported = h.engine.read('tasks', 'A')[0]
  assert.notEqual(imported.id, 'historical')
  assert.equal(imported.completed, false)
  assert.equal(h.table('tasks').get(imported.id).completed, false)
  assert.equal(h.storage.getItem(historyKey), accountHistory)
  assert.equal(JSON.stringify(h.table('user_settings').get('A')), profile)
  assert.equal(JSON.stringify(toHistory(h.engine.read('completions', 'A'))), streakInputs)
  for (const [key, value] of guestEntries) assert.equal(h.storage.getItem(key), value)
  assert.equal(h.state.calls.slice(calls).some(call => call.table === 'user_settings'), false)
  assert.deepEqual(h.engine.importData('A', 'guest'), { tasks: 0, notes: 0 })
  assert.equal(h.storage.getItem(historyKey), accountHistory)
})

test('eligibility counts only new source IDs and preserves note parent remapping on incremental imports', async () => {
  const h = setup({ tasks: [task('old')], notes: [note('hub')] })
  h.engine.importData('A', 'guest')
  h.switchTo(null)
  h.engine.change('tasks', null, task('new'))
  h.engine.change('notes', null, { ...note('child'), parentId: 'hub' })
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  assert.equal(offer.tasks, 1)
  assert.equal(offer.notes, 1)
  h.prompt.importGuest(offer)
  const notes = h.engine.read('notes', 'A')
  assert.equal(notes.length, 2)
  assert.equal(notes[1].parentId, notes[0].id)
})

test('account switch closes the prompt and rejects old import/dismiss actions without touching B', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  h.switchTo('B')
  assert.equal(h.prompt.getSnapshot(), null)
  assert.equal(h.prompt.importGuest(offer), false)
  assert.equal(h.prompt.dismiss(offer), false)
  assert.throws(() => h.engine.importData('B', 'guest', offer), /destination changed/)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
  assert.deepEqual(h.engine.read('tasks', 'B'), [])
  assert.equal(h.storage.getItem('atuw:v2:user:B:guest-import-dismissal'), null)
  await h.engine.initializeAccount('B')
  assert.equal(h.prompt.getSnapshot().offer.ownerId, 'B')
})

test('switching accounts during delayed initialization cannot open the previous account prompt', async () => {
  const h = setup()
  const gate = h.pause('select', 'tasks')
  const old = h.engine.initializeAccount('A')
  await gate.entered
  h.switchTo('B')
  gate.release()
  assert.equal((await old).ok, false)
  assert.equal(h.prompt.getSnapshot(), null)
  await h.engine.initializeAccount('B')
  assert.equal(h.prompt.getSnapshot().offer.ownerId, 'B')
})

test('account changes between collection copies abort the remaining import and all import-triggered uploads', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  let switched = false
  const unsubscribe = h.engine.subscribe(() => {
    if (!switched && h.engine.read('tasks', 'A').length) { switched = true; h.switchTo('B') }
  })
  const calls = h.state.calls.length
  assert.equal(h.prompt.importGuest(offer), false)
  unsubscribe()
  assert.equal(h.prompt.getSnapshot(), null)
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  assert.equal(h.engine.read('notes', 'A').length, 0)
  assert.deepEqual(h.engine.read('tasks', 'B'), [])
  assert.deepEqual(h.engine.read('notes', 'B'), [])
  assert.equal(h.state.calls.length, calls)
})

test('reset invalidates an open offer and forbids importing with its old epoch', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  await h.engine.reset('A')
  assert.equal(h.prompt.getSnapshot(), null)
  assert.throws(() => h.engine.importData('A', 'guest', offer), /Reset pending/)
})

test('new guest data while open updates counts and rejects stale consent', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const old = h.prompt.getSnapshot().offer
  // Another guest workspace writer can update the source while this account is open.
  const source = JSON.parse(h.storage.getItem('atuw:v2:guest:tasks'))
  source.items.push(task('new'))
  source.pending.new = 'new-revision'
  h.storage.setItem('atuw:v2:guest:tasks', JSON.stringify(source))
  h.engine.notifyExternal()
  assert.equal(h.prompt.getSnapshot().offer.tasks, 2)
  assert.equal(h.prompt.importGuest(old), false)
  assert.throws(() => h.engine.importData('A', 'guest', old), /Guest data changed/)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
})

test('dismissal storage failure keeps the dialog open and sources untouched', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  h.state.quota = true
  assert.equal(h.prompt.dismiss(offer), false)
  assert.match(h.prompt.getSnapshot().error, /Quota/)
  h.state.quota = false
  assert.equal(h.prompt.dismiss(h.prompt.getSnapshot().offer), true)
  assert.deepEqual(h.engine.read('tasks', 'A'), [])
})

test('session-storage unavailability still prevents prompt repetition in memory', async () => {
  const h = setup()
  h.prompt.dispose()
  const prompt = createGuestImportPrompt(h.engine, { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } })
  await h.engine.initializeAccount('A')
  assert.ok(prompt.getSnapshot())
  h.switchTo(null)
  h.switchTo('A')
  await h.engine.initializeAccount('A')
  assert.equal(prompt.getSnapshot(), null)
})

test('double-clicks and offline repeat imports never duplicate copies or touch completion history', async () => {
  const h = setup()
  await h.engine.initializeAccount('A')
  const offer = h.prompt.getSnapshot().offer
  const history = h.storage.getItem('atuw:v2:user:A:completions')
  h.state.online = false
  assert.deepEqual(h.prompt.importGuest(offer), { tasks: 1, notes: 1 })
  assert.equal(h.prompt.importGuest(offer), false)
  await h.engine.sync('tasks', 'A')
  await h.engine.sync('notes', 'A')
  assert.deepEqual(h.engine.importData('A', 'guest'), { tasks: 0, notes: 0 })
  h.state.online = true
  await h.engine.sync('tasks', 'A')
  await h.engine.sync('notes', 'A')
  assert.equal(h.engine.read('tasks', 'A').length, 1)
  assert.equal(h.engine.read('notes', 'A').length, 1)
  assert.equal(h.table('tasks').size, 1)
  assert.equal(h.table('neural_notes').size, 1)
  assert.equal(h.storage.getItem('atuw:v2:user:A:completions'), history)
})

test('read-only accounts cannot initialize a prompt or use manual import', async () => {
  const h = harness({ writeAccess: () => false })
  h.storage.setItem('atuw_neural_notes:guest', JSON.stringify([note()]))
  const prompt = createGuestImportPrompt(h.engine, sessionStore())
  prompt.start()
  assert.equal((await h.engine.initializeAccount('A')).ok, false)
  assert.equal(prompt.getSnapshot(), null)
  assert.throws(() => prompt.openManual(), /read-only/)
  assert.equal(h.state.calls.length, 0)
})

test('destination ID collisions cannot overwrite existing tasks during import', () => {
  let serial = 0
  const h = harness({ uuid: () => ['token1', 'token2', 'existing', 'fresh'][serial++] || `token-${serial}` })
  h.switchTo(null)
  h.engine.change('tasks', null, task('guest'))
  h.switchTo('A')
  h.engine.change('tasks', 'A', { ...task('existing'), title: 'Keep exactly' })
  h.engine.importData('A', 'guest')
  assert.equal(h.engine.read('tasks', 'A').length, 2)
  assert.equal(h.engine.read('tasks', 'A').find(item => item.id === 'existing').title, 'Keep exactly')
  assert.equal(h.engine.read('tasks', 'A').find(item => item.id === 'fresh').title, 'Task')
})

test('new guest branches remain accessible when their previously imported parent was intentionally deleted', () => {
  const h = setup({ tasks: [], notes: [note('hub')] })
  h.engine.importData('A', 'guest')
  const parentId = h.engine.read('notes', 'A')[0].id
  h.engine.save('notes', 'A', [], [], [parentId])
  h.switchTo(null)
  h.engine.change('notes', null, { ...note('child'), parentId: 'hub' })
  h.switchTo('A')
  assert.deepEqual(h.engine.importData('A', 'guest'), { tasks: 0, notes: 1 })
  const notes = h.engine.read('notes', 'A')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].parentId, null)
})
