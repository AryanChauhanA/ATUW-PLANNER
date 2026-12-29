import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGuestBrowser } from './browserHarness.mjs'

const title = 'A longer Neural Notes title for planning a thoughtful and sustainable week'
const fixture = (theme, accent, enabled = true) => `if(!localStorage.getItem('__polish')){
  localStorage.setItem('atuw-theme',${JSON.stringify(theme)});
  localStorage.setItem('atuw:v2:guest:settings',JSON.stringify({items:[{id:'displayName',value:'Planner'},{id:'accentColor',value:${JSON.stringify(accent)}},{id:'audioChimes',value:${enabled}}],pending:{},deleted:{},imports:{}}));
  localStorage.setItem('atuw_neural_notes:guest',JSON.stringify([{id:'hub',title:${JSON.stringify(title)},content:'Guest thought',parentId:null}]));
  localStorage.setItem('atuw_neural_notes',JSON.stringify([{id:'old',title:'Disposable older note',parentId:null}]));
  localStorage.setItem('__polish','1');
}
window.__audio = {contexts:0, starts:[], resumes:0};
const NativeAudioContext=window.AudioContext;
if(NativeAudioContext) window.AudioContext=class extends NativeAudioContext {
  constructor(options){super(options); window.__audio.contexts++}
  resume(){window.__audio.resumes++; return super.resume()}
  createOscillator(){const osc=super.createOscillator(), start=osc.start.bind(osc); osc.start=when=>{window.__audio.starts.push({when,now:this.currentTime,state:this.state});return start(when)};return osc}
};`

test('Phase 2 polish in disposable signed-out Chromium', { timeout: 180000 }, async suite => {
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  for (const mobile of [false, true]) for (const theme of ['light', 'dark']) for (const accent of ['cyan', 'magenta', 'emerald', 'amber']) {
    await suite.test(`${mobile ? 'mobile' : 'desktop'} ${theme}/${accent}: clean layout and long titles`, async t => {
      const page = await browser.page('/', { contextId: await browser.context(), width: mobile ? 390 : 1440, height: mobile ? 844 : 1000, mobile, initScript: fixture(theme, accent) })
      t.after(page.close)
      await page.wait(`!document.body.innerText.includes('read-only in this tab')`)
      assert.equal(await page.evaluate(`document.documentElement.classList.contains('${theme}')`), true)
      const expected = { cyan: '#0ea5e9', magenta: '#d946ef', emerald: '#10b981', amber: '#f59e0b' }[accent]
      assert.equal(await page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim()`), expected)
      const decoration = await page.evaluate(`(()=>{const s=getComputedStyle(document.querySelector('.planner-backdrop'),'::before');return {mask:s.maskImage,events:s.pointerEvents,animation:s.animationName}})()`)
      assert.match(decoration.mask, /data:image\/svg/)
      assert.equal(decoration.events, 'none')
      assert.equal(decoration.animation, 'none')
      for (const path of ['/', '/schedule', '/notes', '/settings']) {
        await page.navigate(path)
        if (mobile) {
          await page.evaluate('new Promise(resolve=>setTimeout(resolve,350))')
          const centers = await page.evaluate(`(()=>{const pill=document.querySelector('.mobile-nav-selection > div').getBoundingClientRect();const icon=document.querySelector('a[aria-current="page"] svg').getBoundingClientRect();return {x:Math.abs(pill.x+pill.width/2-icon.x-icon.width/2),y:Math.abs(pill.y+pill.height/2-icon.y-icon.height/2)}})()`)
          assert.ok(centers.x <= 1 && centers.y <= 1, `${path} centered: ${JSON.stringify(centers)}`)
        }
        assert.equal(await page.evaluate('document.documentElement.scrollWidth > innerWidth'), false, `${path} has no page overflow`)
        if (path === '/notes') {
          const label = await page.evaluate(`(()=>{const n=Array.from(document.querySelectorAll('h3')).find(n=>n.textContent.trim()===${JSON.stringify(title)});const s=getComputedStyle(n);return {overflow:n.scrollWidth>n.clientWidth,height:n.scrollHeight>n.clientHeight,whiteSpace:s.whiteSpace}})()`)
          assert.equal(label.overflow, false)
          assert.equal(label.height, false)
          assert.equal(label.whiteSpace, 'normal')
          await page.text(title, 'h3')
          assert.equal(await page.evaluate(`(()=>{const n=document.querySelector('input[placeholder="Hub Title..."]');const r=n.getBoundingClientRect(),p=n.parentElement.getBoundingClientRect();return r.left>=p.left&&r.right<=p.right&&r.height>=24})()`), true)
        }
      }
    })
  }
  for (const mobile of [false, true]) for (const enabled of [true, false]) {
    await suite.test(`${mobile ? 'mobile' : 'desktop'} first/repeat dialog audio, enabled=${enabled}`, async t => {
      const page = await browser.page('/settings', { contextId: await browser.context(), width: mobile ? 390 : 1440, height: mobile ? 844 : 1000, mobile, initScript: fixture('dark', 'cyan', enabled) })
      t.after(page.close)
      await page.wait(`!document.body.innerText.includes('read-only in this tab')`)
      let count = 0
      for (const label of ['Clear Schedule', 'Factory Reset Data', 'Recover older data']) for (let repeat = 0; repeat < 2; repeat++) {
        await page.button(label)
        await page.wait('!!document.querySelector("dialog[open]")')
        if (enabled) await page.wait(`window.__audio.starts.length===${++count}`, 'exactly one existing sound per opening')
        await page.dialogButton('Cancel')
        await page.wait('!document.querySelector("dialog[open]")')
        assert.equal(await page.evaluate('window.__audio.starts.length'), enabled ? count : 0)
      }
      await page.navigate('/schedule')
      const day = await page.evaluate('(new Date().getDay()+6)%7')
      await page.click(`document.querySelector('[data-hour="0"]').children[${day + 1}]`)
      await page.fill('input[placeholder="Task Name"]', 'Audio regression task')
      await page.button('Save')
      await page.wait('!document.querySelector(\'input[placeholder="Task Name"]\')')
      if (enabled) await page.wait(`window.__audio.starts.length===${++count}`)
      await page.navigate('/')
      for (let repeat = 0; repeat < 2; repeat++) {
        await page.text('Audio regression task')
        if (enabled) { count += 2; await page.wait(`window.__audio.starts.length===${count}`) }
        await page.text('Audio regression task')
        assert.equal(await page.evaluate('window.__audio.starts.length'), enabled ? count : 0, 'undo stays silent')
      }
      const audio = await page.evaluate('window.__audio')
      assert.equal(audio.contexts, enabled ? 1 : 0)
      for (const start of audio.starts) {
        assert.equal(start.state, 'running')
        assert.ok(Math.abs(start.when - start.now) < 0.05, 'starts on the current resumed audio clock')
      }
      assert.equal((await page.stored('notes')).length, 1, 'cancelling dialogs preserves guest notes')
      assert.ok(await page.evaluate(`localStorage.getItem('atuw_neural_notes')`), 'legacy originals preserved')
    })
  }
  assert.deepEqual(browser.errors, [])
  assert.deepEqual(browser.alerts, [])
  assert.deepEqual(browser.blocked, [])
})
