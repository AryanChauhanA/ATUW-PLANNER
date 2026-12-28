import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const old = { id: 'old-overnight', title: 'Sunday 9 PM to Monday 6 AM', day: 'Sun', hour: 21, duration: 540, isRoutine: false, targetDate: '2026-12-27', category: 'Self Study' }
const items = list => ({ items: list, pending: {}, deleted: {}, imports: {} })
const streakText = `Array.from(document.querySelectorAll('span')).find(n=>n.textContent.endsWith(' Day Streak'))?.textContent`
const setup = `{
  if(!localStorage.getItem('__overnightFixture')) {
    localStorage.setItem('atuw:v2:guest:tasks',JSON.stringify(${JSON.stringify(items([old]))}));
    localStorage.setItem('atuw:v2:guest:completions',JSON.stringify(${JSON.stringify(items([
      { id: 'day-one', date: '2026-12-27', taskId: old.id, done: true },
      { id: 'day-two', date: '2026-12-28', taskId: 'previous-completion', done: true },
    ]))}));
    localStorage.setItem('__overnightFixture','1');
  }
  const NativeDate=Date;let instant=NativeDate.parse('2026-12-28T00:30:00Z');
  window.Date=class extends NativeDate {constructor(...args){super(...(args.length?args:[instant]))}static now(){return instant}};
  const interval=setInterval.bind(window),clear=clearInterval.bind(window),ticks=new Map();
  window.setInterval=(fn,ms,...args)=>{const id=interval(fn,ms,...args);if(ms===60000)ticks.set(id,fn);return id};
  window.clearInterval=id=>{ticks.delete(id);clear(id)};
  window.__clockTickCount=()=>ticks.size;
  window.__advanceClock=value=>{instant=NativeDate.parse(value);ticks.forEach(fn=>fn())};
}`

test('Sunday overnight visibility and real-date task conflict integration', { timeout: 60000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  for (const routine of [true, false]) await suite.test(`following Sunday 10 PM accepts a new ${routine ? 'routine' : 'one-time task'}, while genuine Monday overlap is rejected`, async t => {
    const p = await browser.page('/', { contextId: await browser.context(), timezone: 'UTC', initScript: setup })
    t.after(p.close)
    await p.wait(`!document.body.innerText.includes('read-only in this tab')`)
    const history = await p.evaluate(`localStorage.getItem('atuw:v2:guest:completions')`)
    await p.wait(`!!(${streakText})`)
    const streak = await p.evaluate(streakText)
    assert.equal(streak, '2 Day Streak')
    await p.navigate('/schedule')
    await p.wait(`!!document.querySelector('[data-hour="5"]') && __clockTickCount()>0`)
    await p.wait(`document.body.innerText.includes(${JSON.stringify(old.title)})`)
    // The original dated task is still running, so ignoring all expired tasks
    // would not resolve the false next-Sunday conflict reproduced here.
    // The occupied slot normally opens its existing block on pointer click.
    // Dispatch its real slot handler to exercise the modal's overlap safeguard.
    await p.evaluate(`document.querySelector('[data-hour="5"]').children[1].click()`)
    await p.fill('input[placeholder="Task Name"]', 'Genuine Monday conflict')
    await p.click(`Array.from(document.querySelectorAll('button')).find(n=>n.textContent.includes('One-Time'))`)
    await p.button('Save')
    await p.wait(`document.body.innerText.includes('Time conflict detected with')`)
    assert.equal((await p.stored('tasks')).length, 1)
    await p.button('Cancel')

    await p.click(`document.querySelector('[data-hour="22"]').children[7]`)
    await p.fill('input[placeholder="Task Name"]', 'Following Sunday 10 PM')
    if (!routine) await p.click(`Array.from(document.querySelectorAll('button')).find(n=>n.textContent.includes('One-Time'))`)
    await p.button('Save')
    await p.wait(`!document.querySelector('input[placeholder="Task Name"]')`)
    const tasks = await p.stored('tasks')
    assert.equal(tasks.length, 2)
    assert.deepEqual(tasks.find(task=>task.id===old.id), old)
    const created = tasks.find(task=>task.id!==old.id)
    assert.equal(created.hour, 22)
    assert.equal(created.isRoutine, routine)
    assert.equal(created.targetDate, routine ? null : '2027-01-03')
    assert.equal(await p.evaluate(`localStorage.getItem('atuw:v2:guest:completions')`), history)
    await p.navigate('/')
    await p.wait(`!!(${streakText})`)
    assert.equal(await p.evaluate(streakText), streak)
    await p.navigate('/schedule')
    await p.wait(`!!document.querySelector('[data-hour="0"]') && __clockTickCount()>0`)
    await p.evaluate(`__advanceClock('2027-01-03T23:59:00Z')`)
    await p.wait(`document.body.innerText.includes(${JSON.stringify(old.title)})`)
    await p.evaluate(`__advanceClock('2027-01-04T00:00:00Z')`)
    await p.wait(`!document.body.innerText.includes(${JSON.stringify(old.title)})`)
    assert.equal((await p.stored('tasks')).length, 2, 'expiry never deletes history source records')
    assert.equal(await p.evaluate(`localStorage.getItem('atuw:v2:guest:completions')`), history)
  })
  assert.deepEqual(browser.alerts, [])
  assert.deepEqual(browser.blocked, [])
  assert.deepEqual(browser.errors, [])
})
