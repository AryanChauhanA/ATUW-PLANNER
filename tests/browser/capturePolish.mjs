// Disposable signed-out screenshots; no installed browser profile or cloud access.
import { mkdir, writeFile } from 'node:fs/promises'
import { localGuestBrowser } from './browserHarness.mjs'

const phase = process.argv[2]
if (!['before', 'after'].includes(phase)) throw new Error('Choose before or after')
const directory = new URL('../../artifacts/phase2-polish/', import.meta.url)
await mkdir(directory, { recursive: true })
const browser = await localGuestBrowser()
const title = 'A longer Neural Notes title for planning a thoughtful and sustainable week'
try {
  for (const mobile of [false, true]) {
    const page = await browser.page('/', {
      contextId: await browser.context(), width: mobile ? 390 : 1440, height: mobile ? 844 : 1000, mobile,
      initScript: `if(!localStorage.getItem('__polish')){
        localStorage.setItem('atuw-theme','dark');
        localStorage.setItem('atuw:v2:guest:settings',JSON.stringify({items:[{id:'displayName',value:'Planner'},{id:'accentColor',value:'cyan'}],pending:{},deleted:{},imports:{}}));
        localStorage.setItem('atuw_neural_notes:guest',JSON.stringify([{id:'hub',title:${JSON.stringify(title)},content:'Ideas for the week',parentId:null,updatedAt:'2026-12-29T10:00:00Z'}]));
        localStorage.setItem('__polish','1');}`,
    })
    await page.wait(`!document.body.innerText.includes('read-only in this tab')`)
    for (const route of ['/', '/schedule', '/notes', '/settings']) {
      await page.navigate(route)
      await page.evaluate('new Promise(resolve=>setTimeout(resolve,400))')
      const name = `${phase}-${mobile ? 'mobile' : 'desktop'}-${route.slice(1) || 'dashboard'}.png`
      await writeFile(new URL(name, directory), await page.screenshot())
      console.log(name)
    }
    if (phase === 'after') {
      await page.button('Dark')
      await page.wait("document.documentElement.classList.contains('light')")
      await page.click("document.querySelector('button.bg-emerald-500')")
      await page.wait("document.documentElement.classList.contains('theme-emerald')")
      for (const route of ['/', '/schedule', '/notes', '/settings']) {
        await page.navigate(route)
        await page.evaluate('new Promise(resolve=>setTimeout(resolve,400))')
        const name = `after-${mobile ? 'mobile' : 'desktop'}-light-emerald-${route.slice(1) || 'dashboard'}.png`
        await writeFile(new URL(name, directory), await page.screenshot())
        console.log(name)
      }
    }
    await page.close()
  }
} finally { await browser.cleanup() }
