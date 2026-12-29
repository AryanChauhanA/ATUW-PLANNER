import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { localGuestBrowser } from './browserHarness.mjs'

const output = new URL('../../artifacts/test-output/scrollbars/', import.meta.url)
const initScript = theme => `{
  const NativeDate=Date;window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:['2026-12-29T10:00:00Z']))}static now(){return NativeDate.parse('2026-12-29T10:00:00Z')}};
  localStorage.setItem('atuw-theme',${JSON.stringify(theme)});
  const envelope=items=>JSON.stringify({items,pending:{},deleted:{},imports:{}});
  localStorage.setItem('atuw:v2:guest:settings',envelope([{id:'displayName',value:'Scrollbar review'},{id:'audioChimes',value:false}]));
  localStorage.setItem('atuw:v2:guest:tasks',envelope(Array.from({length:24},(_,hour)=>({id:'task'+hour,title:'Task '+hour,day:'Tue',hour,duration:30,isRoutine:true}))));
  localStorage.setItem('atuw:v2:guest:notes',envelope([
    {id:'9999',title:'Scrollbar hub',content:Array(120).fill('Long editor content').join(String.fromCharCode(10)),parentId:null},
    ...Array.from({length:60},(_,i)=>({id:String(200+i),title:'Other hub '+i,content:'',parentId:null})),
    ...Array.from({length:30},(_,i)=>({id:String(1000+i),title:'Branch '+i,content:'Branch content',parentId:'9999'}))
  ]));
}`
// Inspect actual scroll containers and their geometry, including native gutters.
const snapshot = `(()=>Array.from(document.querySelectorAll('html,body,main,main *,dialog,dialog *')).filter(n=>{
  const s=getComputedStyle(n);return n.getBoundingClientRect().width>0&&(/auto|scroll/.test(s.overflowX+' '+s.overflowY)||n.tagName==='TEXTAREA');
}).map(n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return {
  tag:n.tagName,classes:n.className,rect:[r.x,r.y,r.width,r.height],client:[n.clientWidth,n.clientHeight],offset:[n.offsetWidth,n.offsetHeight],extent:[n.scrollWidth,n.scrollHeight],overflow:[s.overflowX,s.overflowY],behavior:s.scrollBehavior,scrollbarWidth:s.scrollbarWidth
}}))()`

async function checkLayout(page, label) {
  const styled = await page.evaluate(snapshot)
  assert.ok(styled.length > 0, `${label}: real scroll containers`)
  // Remove only standard scrollbar color declarations in this disposable document,
  // then restore its original compiled styles. No source or storage is changed.
  await page.evaluate(`(()=>{window.__scrollbarSheets=[...document.querySelectorAll('style')].filter(n=>n.textContent.includes('--scrollbar-thumb')).map(n=>[n,n.textContent]);
    const strip=rules=>{for(const rule of rules){if(rule.style)rule.style.removeProperty('scrollbar-color');if(rule.cssRules)strip(rule.cssRules)}};
    for(const [node] of __scrollbarSheets)strip(node.sheet.cssRules);})()`)
  assert.deepEqual(await page.evaluate(snapshot), styled, `${label}: native and themed layout/gutters/scroll behavior match exactly`)
  await page.evaluate(`for(const [node,text] of __scrollbarSheets)node.textContent=text;delete window.__scrollbarSheets`)
  const colors = await page.evaluate(`(()=>Array.from(document.querySelectorAll('main,main *,dialog')).filter(n=>n.getBoundingClientRect().width>0&&/auto|scroll/.test(getComputedStyle(n).overflow)).map(n=>getComputedStyle(n).scrollbarColor))()`)
  assert.ok(colors.length)
  assert.ok(colors.every(color=>color!=='auto'), `${label}: all visible scrollers inherit themed colors`)
}

test('scrollbar themes preserve native layout and scrolling in isolated guest browsers', { timeout: 120000 }, async suite => {
  await mkdir(output, { recursive: true })
  const browser = await localGuestBrowser()
  suite.after(browser.cleanup)
  for (const mobile of [false, true]) for (const theme of ['light', 'dark']) {
    await suite.test(`${mobile ? 'mobile' : 'desktop'} ${theme}: all routes, both grid axes, notes and hover`, async t => {
      const page = await browser.page('/', { contextId: await browser.context(), width: mobile ? 390 : 1024, height: mobile ? 844 : 768, mobile, timezone: 'UTC', initScript: initScript(theme) })
      t.after(page.close)
      await page.wait(`!document.body.innerText.includes('read-only in this tab')`)
      for (const route of ['/', '/schedule', '/notes', '/settings']) {
        await page.navigate(route)
        await checkLayout(page, route)
        if (route === '/schedule') {
          assert.equal(await page.evaluate(`(()=>{const grid=document.querySelector('main .overflow-auto');grid.scrollTo({left:120,top:500,behavior:'instant'});return grid.scrollWidth>grid.clientWidth&&grid.scrollHeight>grid.clientHeight&&grid.scrollLeft>0&&grid.scrollTop===500})()`), true)
          await writeFile(new URL(`${mobile ? 'mobile' : 'desktop'}-${theme}-grid.png`, output), await page.screenshot())
        }
        if (route === '/notes') {
          await page.text('Scrollbar hub', 'h3')
          await checkLayout(page, 'Notes editor and branches')
          assert.equal(await page.evaluate(`(()=>{const n=document.querySelector('textarea[placeholder="Start typing your main thought here..."]');n.scrollTop=100;return n.scrollTop>0})()`), true)
          assert.equal(await page.evaluate(`(()=>{const n=document.querySelector('textarea[placeholder="Start typing your main thought here..."]').parentElement.querySelector('.overflow-x-auto');n.scrollLeft=100;return n.scrollLeft>0})()`), true)
        }
      }
      await page.evaluate(`const probe=document.createElement('div');probe.id='scrollbar-hover-probe';probe.style.cssText='position:fixed;left:10px;top:10px;width:150px;height:100px;overflow:auto;z-index:9999;background:var(--bg-main)';probe.innerHTML='<div style="height:300px">Disposable hover probe</div>';document.body.append(probe)`)
      await page.click(`document.querySelector('#scrollbar-hover-probe')`)
      assert.equal(await page.evaluate(`(()=>{const n=document.querySelector('#scrollbar-hover-probe'),s=getComputedStyle(n);return n.matches(':hover')&&s.scrollbarColor!=='auto'})()`), true)
      if (await page.evaluate(`matchMedia('(hover:hover)').matches`)) {
        const color = await page.evaluate(`getComputedStyle(document.querySelector('#scrollbar-hover-probe')).scrollbarColor`)
        const hover = theme === 'dark' ? 'rgb(148, 163, 184)' : 'rgb(71, 85, 105)'
        assert.ok(color.startsWith(hover), 'native scrollbar hover feedback follows the theme')
      }
      await page.evaluate(`document.querySelector('#scrollbar-hover-probe').remove()`)
    })
    await suite.test(`${mobile ? 'mobile' : 'desktop'} ${theme}: short-viewport dialog scrolls and cancels safely`, async t => {
      const page = await browser.page('/settings', { contextId: await browser.context(), width: mobile ? 390 : 1024, height: 240, mobile, initScript: initScript(theme) })
      t.after(page.close)
      await page.wait(`!document.body.innerText.includes('read-only in this tab')`)
      const originals = await page.stored('tasks')
      await page.button('Factory Reset Data')
      await page.wait(`!!document.querySelector('dialog[open]')`)
      await checkLayout(page, 'dialog')
      assert.equal(await page.evaluate(`(()=>{const d=document.querySelector('dialog[open]');d.scrollTo({top:100,behavior:'instant'});return d.scrollHeight>d.clientHeight&&d.scrollTop>0})()`), true)
      await writeFile(new URL(`${mobile ? 'mobile' : 'desktop'}-${theme}-dialog.png`, output), await page.screenshot())
      await page.key('Escape')
      assert.deepEqual(await page.stored('tasks'), originals, 'only cancellation is exercised; no reset runs')
    })
  }
  assert.deepEqual(browser.errors, [])
  assert.deepEqual(browser.blocked, [])
})
