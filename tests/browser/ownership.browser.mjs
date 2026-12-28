import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const editable = `!document.body.innerText.includes('read-only in this tab')`
const readOnly = `document.body.innerText.includes('read-only in this tab')`
const title = 'Ownership fixture task'
const fixture = `if(!localStorage.getItem('__ownershipFixture')){
  localStorage.setItem('atuw_tasks:guest',JSON.stringify([{id:'task',title:${JSON.stringify(title)},day:'Sun',hour:21,duration:60,isRoutine:true,category:'Self Study'}]));
  localStorage.setItem('atuw_neural_notes:guest',JSON.stringify([{id:'note',title:'Ownership fixture note',content:'Original',parentId:null}]));
  localStorage.setItem('__ownershipFixture','1');
}`

async function verifyOwner(writer, reader, expected = 'writer') {
  const a = await writer.diagnostics(), b = await reader.diagnostics()
  const locks = b.locks.held.filter(lock => lock.name === 'atuw-writer:guest')
  assert.equal(locks.length, 1, JSON.stringify({ a, b }))
  assert.equal(locks[0].clientId, expected === 'writer' ? a.clientId : b.clientId)
  assert.equal(a.readOnly, expected !== 'writer')
  assert.equal(b.readOnly, expected !== 'reader')
  return { writer: a.clientId, reader: b.clientId }
}

test('repeated guest ownership diagnostics: blocked edits and legitimate transfers', { timeout: 180000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  for (let round = 0; round < 10; round++) await suite.test(`read-only navigation/edit replay ${round + 1}`, async t => {
    const contextId = await browser.context()
    const writer = await browser.page('/schedule', { contextId, diagnostics: true, initScript: fixture })
    await writer.wait(editable)
    await writer.navigate('/notes')
    const reader = await browser.page('/notes', { contextId, diagnostics: true })
    t.after(async () => { await reader.close(); await writer.close() })
    await writer.wait(editable)
    await reader.wait(readOnly)
    await verifyOwner(writer, reader)
    await reader.text('Ownership fixture note', 'h3')
    await reader.fill('input[placeholder="Hub Title..."]', `Blocked note ${round}`)
    assert.equal((await reader.stored('notes'))[0].title, 'Ownership fixture note')
    await verifyOwner(writer, reader)
    await reader.navigate('/schedule')
    await reader.text(title)
    await reader.fill('input[placeholder="Task Name"]', `Blocked task ${round}`)
    await reader.button('Save')
    assert.equal((await reader.stored('tasks'))[0].title, title, JSON.stringify({ trace: browser.diagnostics, writer: await writer.diagnostics(), reader: await reader.diagnostics() }))
    await verifyOwner(writer, reader)
    await reader.button('Cancel')
    await reader.navigate('/notes')
    await reader.text('Ownership fixture note', 'h3')
    await writer.text('Ownership fixture note', 'h3')
    await writer.fill('textarea[placeholder="Start typing your main thought here..."]', `Fresh ${round}`)
    await reader.wait(`document.querySelector('textarea')?.value===${JSON.stringify(`Fresh ${round}`)}`)
    await verifyOwner(writer, reader)
    assert.equal(browser.diagnostics.some(event => event.type === 'write' && event.items.some(item => item.title === `Blocked task ${round}` || item.title === `Blocked note ${round}`)), false)
  })

  await suite.test('writer reload releases its native lock; an initially read-only tab legitimately becomes writer', async t => {
    const contextId = await browser.context()
    const writer = await browser.page('/schedule', { contextId, diagnostics: true, initScript: fixture })
    const reader = await browser.page('/schedule', { contextId, diagnostics: true })
    t.after(async () => { await writer.close(); await reader.close() })
    await reader.wait(readOnly)
    const before = await verifyOwner(writer, reader)
    await writer.reload()
    await reader.wait(editable)
    await writer.wait(readOnly)
    const after = await verifyOwner(writer, reader, 'reader')
    assert.equal(after.reader, before.reader)
    await reader.text(title)
    await reader.fill('input[placeholder="Task Name"]', 'Saved after legitimate reload transfer')
    await reader.button('Save')
    assert.equal((await reader.stored('tasks'))[0].title, 'Saved after legitimate reload transfer')
    assert.ok(browser.diagnostics.some(event => event.type === 'navigation' && event.url.endsWith('/schedule')))
  })

  await suite.test('confirmed handoff reproduces the initially-read-only-then-saved symptom under one native owner', async t => {
    const contextId = await browser.context()
    const writer = await browser.page('/schedule', { contextId, diagnostics: true, initScript: fixture })
    const reader = await browser.page('/schedule', { contextId, diagnostics: true })
    t.after(async () => { await writer.close(); await reader.close() })
    await reader.wait(readOnly)
    await verifyOwner(writer, reader)
    await reader.button('Make this tab editable')
    await verifyOwner(writer, reader)
    await reader.key('Escape')
    await reader.wait(`!document.querySelector('dialog[open]')`)
    await verifyOwner(writer, reader)
    await reader.requestEditing()
    await reader.wait(editable)
    await writer.wait(readOnly)
    await verifyOwner(writer, reader, 'reader')
    await reader.text(title)
    await reader.fill('input[placeholder="Task Name"]', 'Saved after confirmed transfer')
    await reader.button('Save')
    assert.equal((await reader.stored('tasks'))[0].title, 'Saved after confirmed transfer')
  })

  const writes = browser.diagnostics.filter(event => event.type === 'write')
  assert.ok(writes.length > 20)
  assert.deepEqual(writes.filter(event => !event.held.includes('atuw-writer:guest')), [])
  assert.ok(browser.diagnostics.filter(event=>event.type==='native-owners').every(event=>event.owners.length===1), 'each observed native grant has exactly one owner')
  assert.deepEqual(browser.blocked, [])
  assert.deepEqual(browser.errors, [])
  assert.equal(browser.alerts.some(message=>message.startsWith('Make this tab editable?')), false)
  console.log(`Ownership diagnostics: ${writes.length} writes all held the native writer lock; ${browser.diagnostics.filter(e=>e.type==='acquired').length} grants; ${browser.diagnostics.filter(e=>e.type==='navigation').length} navigations; native confirmations: ${browser.diagnostics.filter(e=>e.type==='native-dialog'&&e.message.startsWith('Make this tab editable?')).length}`)
})
