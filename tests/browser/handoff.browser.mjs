import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const editable = `!document.body.innerText.includes('read-only in this tab')`
const readOnly = `document.body.innerText.includes('read-only in this tab')`
const action = 'Make this tab editable'

test('cooperative workspace handoff in isolated signed-out browsers', { timeout: 120000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  async function tabs(count = 2, options = {}) {
    const contextId = await browser.context()
    const pages = []
    for (let index = 0; index < count; index++) pages.push(await browser.page('/', { contextId, ...options }))
    await pages[0].wait(editable)
    for (const page of pages.slice(1)) await page.wait(readOnly)
    return pages
  }
  async function capture(page, title) {
    await page.fill('input[placeholder="Record a thought..."]', title)
    await page.click(`document.querySelector('input[placeholder="Record a thought..."]').closest('form').querySelector('button')`)
  }
  async function holdData(page, name) {
    await page.evaluate(`void navigator.locks.request('atuw-data:guest', async () => { await new Promise(resolve => { window[${JSON.stringify(name)}] = resolve }) })`)
  }

  await suite.test('confirmation is required; successful transfer keeps both tabs open and old writer read-only', async t => {
    const [writer, reader] = await tabs()
    t.after(async () => { await writer.close(); await reader.close() })
    await capture(writer, 'Saved before transfer')
    await reader.button(action)
    await reader.dialogButton('Cancel')
    await writer.wait(editable)
    await reader.wait(readOnly)
    const marker = await reader.evaluate(`window.__handoffDocument = crypto.randomUUID()`)
    await reader.requestEditing()
    await reader.wait(editable, 'requester becomes editable after confirmation')
    await writer.wait(readOnly)
    assert.equal(await reader.evaluate('window.__handoffDocument'), marker)
    assert.equal((await reader.stored('notes'))[0].title, 'Saved before transfer')
    await capture(reader, 'Saved by new writer')
    await capture(writer, 'Blocked old writer')
    assert.equal((await writer.stored('notes')).some(note => note.title === 'Blocked old writer'), false)
    assert.equal((await reader.stored('notes')).length, 2)
  })

  await suite.test('pending work settles before release; requester reloads current data before writes are enabled', async t => {
    const [writer, reader] = await tabs()
    t.after(async () => { await writer.close(); await reader.close() })
    await capture(writer, 'Pending offline note')
    const original = await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`)
    await holdData(writer, '__releaseOldData')
    await writer.wait(`typeof window.__releaseOldData === 'function'`)
    await reader.requestEditing()
    await writer.wait(`document.body.innerText.includes('Pausing edits and preserving pending work')`)
    await writer.wait(`(async () => (await navigator.locks.query()).pending.some(lock => lock.name === 'atuw-data:guest'))()`)
    await holdData(reader, '__releaseNewData')
    await capture(writer, 'Blocked while yielding')
    assert.equal(await writer.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), original)
    await reader.wait(readOnly)
    await writer.evaluate('window.__releaseOldData()')
    await reader.wait(`typeof window.__releaseNewData === 'function'`)
    await reader.wait(`document.body.innerText.includes('Loading current workspace data before allowing edits')`)
    assert.equal(await reader.evaluate(`document.querySelector('dialog[open]').getAttribute('aria-busy')`), 'true')
    await reader.evaluate(`document.querySelector('input[placeholder="Record a thought..."]').focus()`)
    assert.equal(await reader.evaluate(`document.querySelector('dialog[open]').contains(document.activeElement)`), true, 'pending modal keeps the workspace inert until current state loads')
    assert.equal(await reader.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), original)
    await reader.evaluate('window.__releaseNewData()')
    await reader.wait(editable)
    assert.equal(await reader.evaluate(`localStorage.getItem('atuw:v2:guest:notes')`), original)
    await capture(reader, 'Saved after safe load')
    assert.equal((await reader.stored('notes')).length, 2)
  })

  await suite.test('an unresponsive writer is never forced out and receives clear timeout recovery', async t => {
    const [writer, reader] = await tabs()
    t.after(async () => { await writer.resume(); await writer.close(); await reader.close() })
    await capture(writer, 'Writer stays authoritative')
    const originalOwner = await writer.evaluate(`(async () => (await navigator.locks.query()).held.find(lock => lock.name === 'atuw-writer:guest').clientId)()`)
    await writer.suspend()
    await reader.requestEditing()
    await reader.wait(`document.body.innerText.includes('Requesting editing')`, 'frozen-writer handoff request actually starts')
    await reader.wait(`document.body.innerText.includes('may be suspended or unresponsive')`, 'bounded handoff timeout', 22000)
    await reader.wait(readOnly)
    assert.equal((await reader.stored('notes')).length, 1)
    assert.equal(await reader.evaluate(`(async () => (await navigator.locks.query()).held.find(lock => lock.name === 'atuw-writer:guest').clientId)()`), originalOwner)
    await writer.resume()
    await writer.focus()
    await writer.wait(`!!document.querySelector('input[placeholder="Record a thought..."]') && ${editable}`)
    assert.equal(await reader.evaluate(`(async () => (await navigator.locks.query()).held.find(lock => lock.name === 'atuw-writer:guest').clientId)()`), originalOwner)
    assert.equal((await reader.stored('notes')).length, 1)
    await reader.wait(readOnly)
    // Recovery is explicit: closing the original tab releases its actual native
    // lock; the failed request itself must never force that release.
    await writer.close()
    await reader.wait(editable)
    await capture(reader, 'Saved after manual recovery')
    await reader.wait(`JSON.parse(localStorage.getItem('atuw:v2:guest:notes')).items.some(note => note.title === 'Saved after manual recovery')`, 'manual recovery edit is durably saved')
    assert.equal((await reader.stored('notes')).length, 2)
  })

  await suite.test('simultaneous requests leave exactly one editable tab and preserve current records', async t => {
    const pages = await tabs(3)
    const [writer, one, two] = pages
    t.after(async () => { for (const page of pages) await page.close() })
    await capture(writer, 'Keep across competing requests')
    await holdData(writer, '__releaseCompetingData')
    await writer.wait(`typeof window.__releaseCompetingData === 'function'`)
    await one.button(action)
    await two.button(action)
    // Submit both real themed confirmations without racing foreground pointers.
    const request = `document.querySelector('dialog[open] form').requestSubmit()`
    await Promise.all([one.evaluate(request), two.evaluate(request)])
    await writer.wait(`document.body.innerText.includes('Pausing edits')`)
    assert.equal(await one.evaluate(readOnly), true)
    assert.equal(await two.evaluate(readOnly), true)
    await writer.evaluate('window.__releaseCompetingData()')
    await one.wait(`(async () => (await navigator.locks.query()).held.filter(lock => lock.name === 'atuw-writer:guest').length === 1)()`)
    let winners
    for (let attempt = 0; attempt < 40; attempt++) {
      winners = await Promise.all(pages.map(page => page.evaluate(editable)))
      if (winners.filter(Boolean).length === 1) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.equal(winners.filter(Boolean).length, 1)
    assert.equal(winners[0], false)
    const target = pages[winners.findIndex(Boolean)]
    await capture(target, 'Only winner can save')
    assert.equal((await target.stored('notes')).length, 2)
  })

  await suite.test('mobile-sized UI exposes a visible touch-sized action and supports handoff without closing either tab', async t => {
    const [writer, reader] = await tabs(2, { width: 390, height: 844, mobile: true })
    t.after(async () => { await writer.close(); await reader.close() })
    const bounds = await reader.evaluate(`(() => { const button=Array.from(document.querySelectorAll('button')).find(node=>node.textContent.trim()==='${action}'); const r=button.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth}; })()`)
    assert.ok(bounds.height >= 44)
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= bounds.viewportWidth)
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= bounds.viewportHeight)
    assert.equal(bounds.overflow, false)
    await capture(writer, 'Mobile data before handoff')
    await reader.button(action)
    const modal = await reader.evaluate(`(()=>{const r=document.querySelector('dialog[open]').getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,focus:document.activeElement.textContent};})()`)
    assert.ok(modal.x>=0 && modal.y>=0 && modal.right<=modal.width && modal.bottom<=modal.height)
    assert.equal(modal.focus, 'Cancel')
    await reader.dialogButton('Switch editing here')
    await reader.wait(editable)
    await writer.wait(readOnly)
    await capture(reader, 'Mobile data after handoff')
    assert.equal((await reader.stored('notes')).length, 2)
    await writer.requestEditing()
    await writer.wait(editable)
    await reader.wait(readOnly)
    await writer.close()
    await reader.wait(editable, 'automatic handoff still works after a manual handoff', 3500)
  })

  await suite.test('missing Web Locks has a capability message and no misleading takeover button', async t => {
    const page = await browser.page('/', { contextId: await browser.context(), initScript: `Object.defineProperty(navigator, 'locks', { value: undefined })` })
    t.after(page.close)
    await page.wait(`document.body.innerText.includes('does not support Web Locks')`)
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('button')).some(node => node.textContent.trim()==='${action}')`), false)
    assert.equal(await page.evaluate(`document.body.innerText.includes('Another tab owns editing')`), false)
  })

  await suite.test('actual insecure local HTTP is distinguished from a lock held by another tab', async t => {
    const page = await browser.page('/', { contextId: await browser.context(), insecure: true })
    t.after(page.close)
    assert.equal(await page.evaluate('window.isSecureContext'), false)
    await page.wait(`document.body.innerText.includes('Insecure HTTP')`)
    assert.equal(await page.evaluate(`Array.from(document.querySelectorAll('button')).some(node => node.textContent.trim()==='${action}')`), false)
    assert.equal(await page.evaluate(`document.body.innerText.includes('Another tab owns editing')`), false)
  })

  assert.deepEqual(browser.blocked, [])
  assert.deepEqual(browser.errors, [])
})
