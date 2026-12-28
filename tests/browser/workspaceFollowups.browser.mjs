import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const editable = `!document.body.innerText.includes('read-only in this tab')`
const readOnly = `document.body.innerText.includes('read-only in this tab')`
const hub = 'Persistent hub', branch = 'Persistent branch'
const fixture = `if(!localStorage.getItem('__workspaceFixture')){
  localStorage.setItem('atuw_neural_notes:guest',JSON.stringify([
    {id:'hub',title:${JSON.stringify(hub)},content:'Original hub',parentId:null},
    {id:'branch',title:${JSON.stringify(branch)},content:'Original branch',parentId:'hub'}
  ]));localStorage.setItem('__workspaceFixture','1');
}`

test('workspace follow-ups in disposable signed-out browsers', { timeout: 180000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  async function pair(t, options = {}) {
    const contextId = await browser.context()
    const writer = await browser.page('/notes', { contextId, diagnostics: true, initScript: fixture, ...options })
    await writer.wait(editable)
    const reader = await browser.page('/notes', { contextId, diagnostics: true, ...options })
    t.after(async () => { await reader.resume(); await writer.close(); await reader.close() })
    await reader.wait(readOnly)
    await writer.text(hub, 'h3')
    await reader.text(hub, 'h3')
    return { writer, reader }
  }
  async function assertOwner(writer, reader, which = 'writer') {
    const a = await writer.diagnostics(), b = await reader.diagnostics()
    const held = a.locks.held.filter(lock=>lock.name==='atuw-writer:guest')
    assert.equal(held.length, 1)
    assert.equal(held[0].clientId, which === 'writer' ? a.clientId : b.clientId)
    assert.equal(a.readOnly, which !== 'writer')
    assert.equal(b.readOnly, which !== 'reader')
  }

  for (const mobile of [false, true]) await suite.test(`${mobile ? 'mobile' : 'desktop'} writer refresh retains pending data and ownership; actual close still transfers safely`, async t => {
    const { writer, reader } = await pair(t, mobile ? { width: 390, height: 844, mobile: true } : {})
    await writer.fill('textarea[placeholder="Start typing your main thought here..."]', 'Pending before refresh')
    const before = await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`)
    await reader.focus()
    await assertOwner(writer, reader)
    await writer.reload()
    await writer.wait(editable, 'refreshed writer regains editing', 10000)
    await reader.wait(readOnly)
    await assertOwner(writer, reader)
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), before)
    await reader.fill('textarea[placeholder="Start typing your main thought here..."]', 'Blocked after refresh')
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), before)
    await writer.close()
    await reader.wait(editable, 'genuine writer close transfers after bounded navigation grace', 3500)
    await reader.fill('textarea[placeholder="Start typing your main thought here..."]', 'Saved after real close')
    assert.equal((await reader.stored('notes')).find(n=>n.id==='hub').content, 'Saved after real close')
  })

  await suite.test('full-document navigation and return recovers the preferred tab with the replacement writer latest edits', async t => {
    const { writer, reader } = await pair(t)
    await writer.fill('textarea[placeholder="Start typing your main thought here..."]', 'Before navigation')
    await writer.load('/__test-away')
    await writer.wait(`document.body.textContent.includes('Disposable navigation stop')`)
    await reader.wait(editable, 'replacement writer after a real navigation', 3500)
    await reader.fill('textarea[placeholder="Start typing your main thought here..."]', 'Edited while preferred tab was away')
    const current = await reader.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`)
    await writer.load('/notes')
    await writer.wait(`!!document.querySelector('a[href="/notes"]')`)
    await writer.wait(editable, 'returning document safely reclaims editing', 10000)
    await reader.wait(readOnly)
    await assertOwner(writer, reader)
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), current)
    await writer.text(hub, 'h3')
    assert.equal(await writer.evaluate(`document.querySelector('textarea[placeholder="Start typing your main thought here..."]').value`), 'Edited while preferred tab was away')
  })

  await suite.test('an unresponsive replacement is never bypassed by automatic navigation return', async t => {
    const { writer, reader } = await pair(t)
    await writer.load('/__test-away')
    await reader.wait(editable, 'replacement owns native lock', 3500)
    await reader.fill('textarea[placeholder="Start typing your main thought here..."]', 'Preserve frozen writer data')
    const current = await reader.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`)
    const clientId = (await reader.diagnostics()).clientId
    await reader.suspend()
    await writer.load('/notes')
    await writer.wait(`document.body.innerText.includes('may be suspended or unresponsive')`, 'automatic return timeout remains safe', 22000)
    const state = await writer.diagnostics()
    assert.equal(state.readOnly, true)
    assert.equal(state.locks.held.find(lock=>lock.name==='atuw-writer:guest').clientId, clientId)
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), current)
    await writer.focus()
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:handoff:guest')`), null, 'focus cannot silently retry a failed return')
    await reader.resume()
    await reader.wait(editable)
    await writer.requestEditing()
    await writer.wait(editable)
    await reader.wait(readOnly)
    await assertOwner(writer, reader)
  })

  await suite.test('browser history restoration revalidates the session and reacquires the same tab safely', async t => {
    const { writer, reader } = await pair(t)
    const marker = await writer.evaluate('window.__pageCacheMarker=crypto.randomUUID()')
    await writer.load('/__test-away')
    await writer.wait(`document.body.textContent.includes('Disposable navigation stop')`)
    await reader.wait(editable, 'reader can edit while original document is cached', 3500)
    await reader.fill('textarea[placeholder="Start typing your main thought here..."]', 'Latest while history was away')
    await writer.evaluate('history.back()')
    await writer.wait(`location.pathname==='/notes' && !!document.querySelector('a[href="/notes"]')`)
    await writer.wait(editable, 'history return safely owns editing', 10000)
    await reader.wait(readOnly)
    await assertOwner(writer, reader)
    assert.equal((await writer.stored('notes')).find(n=>n.id==='hub').content, 'Latest while history was away')
    console.log(`History return used ${await writer.evaluate('window.__pageCacheMarker') === marker ? 'the cached document' : 'a fresh document'}; session checked before editing.`)
  })

  for (const mobile of [false, true]) await suite.test(`${mobile ? 'mobile' : 'desktop'} notes restore hub, branch, content and creation draft across route switches`, async t => {
    const p = await browser.page('/notes', { contextId: await browser.context(), initScript: fixture, ...(mobile ? { width: 390, height: 844, mobile: true } : {}) })
    t.after(p.close)
    await p.wait(editable)
    await p.text(hub, 'h3')
    await p.text(branch)
    await p.offline(true)
    const content = 'Retained branch content\n'.repeat(80)
    await p.fill('textarea[placeholder="Expand on this connected thought..."]', content)
    if (!mobile) await p.click(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').parentElement.querySelector('button[title="Focus Mode"]')`)
    await p.evaluate(`{const field=document.querySelector('textarea[placeholder="Expand on this connected thought..."]');field.dataset.retained='same-editor';field.setSelectionRange(3,8);field.scrollTop=200;}`)
    const scrollTop = await p.evaluate(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').scrollTop`)
    for (const route of ['/', '/schedule', '/settings']) {
      await p.navigate(route)
      await p.wait(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').getBoundingClientRect().width===0`)
      await p.navigate('/notes')
      await p.wait(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]')?.getBoundingClientRect().width>0`)
      assert.equal(await p.evaluate(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').value`), content)
      assert.equal(await p.evaluate(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').dataset.retained`), 'same-editor')
      assert.deepEqual(await p.evaluate(`{const field=document.querySelector('textarea[placeholder="Expand on this connected thought..."]');[field.selectionStart,field.selectionEnd,field.scrollTop]}`), [3,8,scrollTop])
    }
    await p.offline(false)
    if (!mobile) await p.click(`document.querySelector('textarea[placeholder="Expand on this connected thought..."]').parentElement.querySelector('button[title="Exit Focus Mode"]')`)
    if (mobile) await p.button('Back')
    await p.button('ADD BRANCH')
    await p.fill('#note-name', 'Unsubmitted branch draft')
    await p.evaluate('history.back()') // Browser navigation works even with a modal draft open.
    await p.wait(`location.pathname==='/settings'`)
    await p.navigate('/notes')
    await p.wait(`document.querySelector('#note-name')?.getBoundingClientRect().width>0`)
    assert.equal(await p.evaluate(`document.querySelector('#note-name').value`), 'Unsubmitted branch draft')
    await p.button('Cancel')
  })

  await suite.test('mobile recovery confirmation shows eligible counts and cancellation preserves guest import behavior', async t => {
    const initScript = `localStorage.setItem('atuw_tasks',JSON.stringify([{id:'older-task',title:'Older task',day:'Mon',hour:1,duration:60}]));localStorage.setItem('atuw_neural_notes',JSON.stringify([{id:'older-note',content:'Older note'}]));`
    const p = await browser.page('/settings', { contextId: await browser.context(), width: 390, height: 844, mobile: true, initScript })
    t.after(p.close)
    await p.wait(editable)
    await p.button('Recover older data')
    const counts = await p.evaluate(`Array.from(document.querySelectorAll('dialog[open] dl>div')).map(n=>[n.querySelector('dt').textContent,n.querySelector('dd').textContent])`)
    assert.deepEqual(counts, [['Tasks eligible', '1'], ['Notes eligible', '1']])
    const geometry = await p.evaluate(`(()=>{const r=document.querySelector('dialog[open]').getBoundingClientRect();return [r.left,r.right,innerWidth,r.top,r.bottom,innerHeight]})()`)
    assert.ok(geometry[0]>=0 && geometry[1]<=geometry[2] && geometry[3]>=0 && geometry[4]<=geometry[5])
    await p.dialogButton('Cancel')
    assert.equal((await p.stored('tasks')).length, 0)
    assert.equal((await p.stored('notes')).length, 0)
    assert.equal(await p.evaluate(`Array.from(document.querySelectorAll('button')).some(n=>n.textContent.trim()==='Import guest data')`), false, 'signed-out guest import visibility stays unchanged')
  })

  await suite.test('guest naming and Settings rename still work without opening account-name or import prompts', async t => {
    const p = await browser.page('/', { contextId: await browser.context(), width: 390, height: 844, mobile: true })
    t.after(p.close)
    await p.wait(editable)
    await p.fill('input[placeholder="What is your name?"]', 'Chosen local guest')
    await p.key('Enter')
    await p.wait(`!document.querySelector('input[placeholder="What is your name?"]')`)
    await p.navigate('/settings')
    await p.fill('input[placeholder="What should we call you?"]', 'Renamed local guest')
    await p.navigate('/')
    await p.wait(`document.body.innerText.includes('Renamed local guest')`)
    await p.reload()
    await p.wait(`document.body.innerText.includes('Renamed local guest')`)
    assert.equal(await p.evaluate(`!!document.querySelector('dialog[open]')`), false)
  })

  assert.deepEqual(browser.diagnostics.filter(event=>event.type==='write' && !event.held.includes('atuw-writer:guest')), [])
  assert.ok(browser.alerts.every(message=>message.startsWith('This workspace is read-only in this tab.')))
  assert.deepEqual(browser.errors, [])
  assert.deepEqual(browser.blocked, [])
})
