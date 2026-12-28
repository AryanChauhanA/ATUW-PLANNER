import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const envelope = items => ({ items, pending: {}, deleted: {}, imports: {} })
const task = (id, fields = {}) => ({ id, title: id, day: 'Mon', hour: 10, duration: 60, isRoutine: true, ...fields })
const fixture = {
  'atuw:v2:guest:tasks': envelope([task('Current task')]),
  'atuw:v2:guest:notes': envelope([{ id: 'note', title: 'Keep this note', content: 'Disposable fixture' }]),
  'atuw:v2:guest:completions': envelope([{ id: 'history', date: '2026-12-27', taskId: 'Current task', done: true }]),
  'atuw:v2:guest:settings': envelope([{ id: 'displayName', value: 'Disposable guest' }]),
  'atuw:v2:guest:snapshots': envelope([{ id: 'snapshot', tasks: [task('Snapshot task')] }]),
  // Synthetic scoped caches only; no session or authentication is fabricated.
  'atuw:v2:user:disposable-other:tasks': { ...envelope([task('Other account')]), pending: { 'Other account': 'unsynced' } },
  'atuw_tasks': [task('Legacy task')],
  'atuw_neural_notes': [{ id: 'legacy-note', title: 'Legacy note', content: 'Preserve original' }],
}
function seed(data) {
  return `if (!localStorage.getItem('__disposableFixture')) { for(const [key,value] of Object.entries(${JSON.stringify(data)})) localStorage.setItem(key,JSON.stringify(value)); localStorage.setItem('__disposableFixture','1'); }`
}
function clock(date) {
  return `{
    const NativeDate = Date; let instant = NativeDate.parse(${JSON.stringify(date)});
    window.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [instant])); } static now() { return instant; } };
    const interval = window.setInterval.bind(window), clear = window.clearInterval.bind(window), ticks = new Map();
    window.setInterval = (fn, ms, ...args) => { const id=interval(fn,ms,...args); if(ms===60000) ticks.set(id,fn); return id; };
    window.clearInterval = id => { ticks.delete(id); clear(id); };
    window.__advanceClock = value => { instant=NativeDate.parse(value); ticks.forEach(fn => fn()); };
  }`
}
const open = `!!document.querySelector('dialog[open]')`
const closed = `!document.querySelector('dialog[open]')`
const stored = key => `localStorage.getItem(${JSON.stringify(key)})`

test('themed confirmations and expiry in isolated signed-out browsers', { timeout: 120000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  async function page(t, data = fixture, options = {}) {
    const contextId = await browser.context()
    const result = await browser.page('/settings', { contextId, ...options, initScript: seed(data) + (options.initScript || '') })
    t.after(result.close)
    await result.wait(`!document.body.innerText.includes('read-only in this tab')`)
    return { result, contextId }
  }

  await suite.test('recovery Cancel/Escape preserve originals; keyboard confirmation copies once and keeps history', async t => {
    const { result: p } = await page(t)
    const history = await p.evaluate(stored('atuw:v2:guest:completions'))
    const original = await p.evaluate(stored('atuw_tasks'))
    await p.button('Recover older data')
    await p.wait(open)
    assert.match(await p.evaluate(`document.querySelector('dialog').innerText`), /unknown ownership into this guest workspace/)
    assert.equal(await p.evaluate(`document.activeElement.textContent`), 'Cancel')
    await p.key('Escape')
    await p.wait(closed)
    assert.equal((await p.stored('tasks')).length, 1)
    assert.equal(await p.evaluate(`document.activeElement.textContent`), 'Recover older data')
    await p.button('Recover older data')
    await p.dialogButton('Cancel')
    await p.wait(closed)
    await p.button('Recover older data')
    await p.key('Tab')
    assert.equal(await p.evaluate(`document.activeElement.textContent`), 'Recover older data')
    await p.key('Enter')
    await p.wait(closed)
    await p.wait(`!Array.from(document.querySelectorAll('button')).some(n=>n.textContent.trim()==='Recover older data')`)
    assert.equal((await p.stored('tasks')).length, 2)
    assert.equal((await p.stored('notes')).length, 2)
    assert.equal(await p.evaluate(stored('atuw_tasks')), original)
    assert.equal(await p.evaluate(stored('atuw:v2:guest:completions')), history)
    await p.reload()
    assert.equal((await p.stored('tasks')).length, 2)
    assert.equal(await p.evaluate(`document.querySelectorAll('dialog').length`), 0)
  })

  for (const action of ['Clear Schedule', 'Factory Reset Data']) await suite.test(`${action}: cancellation and confirmed guest-only scope`, async t => {
    const { result: p } = await page(t)
    const original = await p.evaluate(`Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)]))`)
    await p.button(action)
    await p.wait(open)
    assert.match(await p.evaluate(`document.querySelector('dialog').className`), /border-red-500/)
    await p.dialogButton('Cancel')
    await p.wait(closed)
    for (const key of Object.keys(fixture)) assert.equal(await p.evaluate(stored(key)), original[key])
    await p.button(action)
    const marker = await p.evaluate('window.__confirmationDocument=crypto.randomUUID()')
    await p.dialogButton(action)
    await p.wait(`window.__confirmationDocument!==${JSON.stringify(marker)}`)
    await p.wait(`!!document.querySelector('a[href="/notes"]')`)
    assert.equal((await p.stored('tasks')).length, 0)
    for (const name of ['notes', 'completions', 'settings', 'snapshots']) {
      if (action === 'Clear Schedule') assert.equal(await p.evaluate(stored(`atuw:v2:guest:${name}`)), original[`atuw:v2:guest:${name}`])
      else assert.equal((await p.stored(name)).length, 0)
    }
    for (const key of ['atuw_tasks', 'atuw_neural_notes', 'atuw:v2:user:disposable-other:tasks']) assert.equal(await p.evaluate(stored(key)), original[key])
    assert.equal(await p.evaluate(`JSON.parse(localStorage.getItem('atuw:v2:guest:control')).reset`), null)
  })

  await suite.test('open destructive confirmation cannot write after workspace handoff', async t => {
    const { result: writer, contextId } = await page(t)
    await writer.button('Factory Reset Data')
    const reader = await browser.page('/settings', { contextId })
    t.after(reader.close)
    await reader.wait(`document.body.innerText.includes('read-only in this tab')`)
    await reader.requestEditing()
    await reader.wait(`!document.body.innerText.includes('read-only in this tab')`)
    await writer.dialogButton('Factory Reset Data')
    await writer.wait(`document.querySelector('dialog [role="alert"]')?.innerText.includes('writable tab')`)
    assert.equal((await reader.stored('tasks')).length, 1)
    assert.equal((await reader.stored('notes')).length, 1)
    await writer.dialogButton('Cancel')
  })

  await suite.test('pending reset prevents duplicate confirmation and cannot be dismissed before operations settle', async t => {
    const { result: p } = await page(t)
    await p.evaluate(`void navigator.locks.request('atuw-data:guest',async()=>{await new Promise(resolve=>{window.__releaseData=resolve})})`)
    await p.wait(`typeof window.__releaseData==='function'`)
    await p.button('Clear Schedule')
    const marker = await p.evaluate('window.__pendingDocument=crypto.randomUUID()')
    await p.dialogButton('Clear Schedule')
    await p.wait(`document.querySelector('dialog').getAttribute('aria-busy')==='true'`)
    assert.equal(await p.evaluate(`Array.from(document.querySelectorAll('dialog button')).every(n=>n.disabled)`), true)
    await p.key('Escape')
    assert.equal(await p.evaluate(open), true)
    assert.equal((await p.stored('tasks')).length, 1)
    await p.evaluate('__releaseData()')
    await p.wait(`window.__pendingDocument!==${JSON.stringify(marker)}`)
    await p.wait(`!!document.querySelector('a[href="/notes"]')`)
    assert.equal((await p.stored('tasks')).length, 0)
    assert.equal(await p.evaluate(`JSON.parse(localStorage.getItem('atuw:v2:guest:control')).epoch`), 1)
  })

  await suite.test('partial local reset failure is visible and paused; cancelling and reopening permits a safe retry', async t => {
    const { result: p } = await page(t)
    await p.evaluate(`{ const write=Storage.prototype.setItem; let fail=true; Storage.prototype.setItem=function(key,value){if(fail && key==='atuw:v2:guest:notes'){fail=false;throw new Error('Disposable write failure')} return write.call(this,key,value)} }`)
    await p.button('Factory Reset Data')
    await p.dialogButton('Factory Reset Data')
    await p.wait(`document.querySelector('dialog [role="alert"]')?.innerText.includes('Reset incomplete')`)
    assert.equal((await p.stored('notes')).length, 1)
    assert.ok(await p.evaluate(`JSON.parse(localStorage.getItem('atuw:v2:guest:control')).reset`))
    await p.dialogButton('Cancel')
    await p.button('Factory Reset Data')
    await p.dialogButton('Factory Reset Data')
    await p.wait(`location.pathname==='/' && !document.querySelector('dialog[open]')`)
    assert.equal((await p.stored('notes')).length, 0)
    assert.equal(await p.evaluate(`JSON.parse(localStorage.getItem('atuw:v2:guest:control')).reset`), null)
    assert.equal(await p.evaluate(stored('atuw:v2:user:disposable-other:tasks')), JSON.stringify(fixture['atuw:v2:user:disposable-other:tasks']))
  })

  await suite.test('mobile dialog fits light/dark themes, with touch targets and trapped keyboard focus', async t => {
    const { result: p } = await page(t, fixture, { width: 390, height: 844, mobile: true })
    for (const theme of ['light', 'dark']) {
      await p.evaluate(`document.documentElement.classList.remove('light','dark');document.documentElement.classList.add(${JSON.stringify(theme)})`)
      await p.button('Factory Reset Data')
      await p.wait(open)
      const geometry = await p.evaluate(`(() => { const d=document.querySelector('dialog'), r=d.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,buttons:[...d.querySelectorAll('button')].map(n=>n.getBoundingClientRect().height),color:getComputedStyle(d).backgroundColor}; })()`)
      assert.ok(geometry.left >= 0 && geometry.right <= geometry.width)
      assert.ok(geometry.top >= 0 && geometry.bottom <= geometry.height)
      assert.ok(geometry.buttons.every(height => height >= 44))
      assert.notEqual(geometry.color, 'rgba(0, 0, 0, 0)')
      await p.key('Tab', 8)
      await p.key('Tab', 8)
      assert.equal(await p.evaluate(`document.querySelector('dialog').contains(document.activeElement)`), true)
      await p.key('Escape')
      await p.wait(closed)
    }
  })

  await suite.test('controlled rollover expires one-time blocks, retains overnight ending week and routines, preserves history/storage', async t => {
    const data = { ...fixture, 'atuw:v2:guest:tasks': envelope([
      task('Previous week', { isRoutine: false, targetDate: '2026-12-21' }),
      task('Overnight', { isRoutine: false, targetDate: '2026-12-27', day: 'Sun', hour: 23, duration: 120 }),
      task('Recurring'),
    ]) }
    const { result: p } = await page(t, data, { timezone: 'UTC', initScript: clock('2026-12-27T23:30:00Z') })
    await p.navigate('/schedule')
    await p.wait(`document.body.innerText.includes('Previous week') && document.body.innerText.includes('Overnight')`)
    const before = await p.evaluate(`Object.fromEntries(['tasks','completions'].map(n=>[n,localStorage.getItem('atuw:v2:guest:'+n)]))`)
    await p.evaluate(`__advanceClock('2026-12-28T12:00:00Z')`)
    await p.wait(`!document.body.innerText.includes('Previous week') && document.body.innerText.includes('Overnight')`)
    await p.evaluate(`__advanceClock('2027-01-03T23:59:00Z')`)
    await p.wait(`document.body.innerText.includes('Overnight')`)
    await p.evaluate(`__advanceClock('2027-01-04T00:00:00Z')`)
    await p.wait(`!document.body.innerText.includes('Overnight') && document.body.innerText.includes('Recurring')`)
    for (const name of ['tasks','completions']) assert.equal(await p.evaluate(stored(`atuw:v2:guest:${name}`)), before[name])
    assert.equal(await p.evaluate(`Array.from(document.querySelectorAll('button')).some(n=>n.textContent.trim()==='Clear Schedule')`), false)
  })

  for (const [name, targetDate, duration, now, visible] of [
    ['spring-forward real continuation', '2026-03-07', 1500, '2026-03-09T00:30:00-04:00', true],
    ['fall-back phantom continuation', '2026-10-31', 1560, '2026-11-02T12:00:00-05:00', false],
  ]) await suite.test(`DST: ${name}`, async t => {
    const data = { 'atuw:v2:guest:tasks': envelope([task('DST task', { targetDate, duration, day: 'Sat', hour: 23, isRoutine: false })]) }
    const { result: p } = await page(t, data, { timezone: 'America/New_York', initScript: clock(now) })
    await p.navigate('/schedule')
    await p.wait(`document.body.innerText.includes('Weekly Plan') && !!document.querySelector('[data-hour="0"]')`)
    assert.equal(await p.evaluate(`document.body.innerText.includes('DST task')`), visible)
    assert.equal((await p.stored('tasks')).length, 1)
  })
  assert.equal(browser.alerts.length, 0, 'target actions and handoff use no native confirmations')
  assert.deepEqual(browser.errors, [])
})
