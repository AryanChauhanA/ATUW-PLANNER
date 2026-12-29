import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

class Protocol {
  #id = 0
  #pending = new Map()
  #listeners = new Map()
  constructor(socket) {
    this.socket = socket
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const pending = this.#pending.get(message.id)
        if (!pending) return
        this.#pending.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error) pending.reject(new Error(message.error.message))
        else pending.resolve(message.result)
      } else {
        for (const listener of this.#listeners.get(`${message.sessionId || ''}:${message.method}`) || []) listener(message.params)
      }
    })
  }
  send(method, params = {}, sessionId) {
    const id = ++this.#id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(id); reject(new Error(`CDP timed out: ${method}`)) }, 15000)
      this.#pending.set(id, { resolve, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
  on(sessionId, method, listener) {
    const key = `${sessionId || ''}:${method}`
    const listeners = this.#listeners.get(key) || []
    listeners.push(listener)
    this.#listeners.set(key, listeners)
  }
}

export async function localGuestBrowser() {
  const root = resolve(tmpdir())
  const temporary = await mkdtemp(join(root, 'atuw-guest-browser-'))
  let server, chrome, protocol
  const errors = [], alerts = [], blocked = [], cancelledInterceptions = [], diagnostics = []
  const cleanup = async () => {
    if (protocol) await protocol.send('Browser.close').catch(() => {})
    protocol?.socket.close()
    if (chrome && chrome.exitCode === null) {
      await Promise.race([new Promise(done => chrome.once('exit', done)), delay(3000)])
      if (chrome.exitCode === null) chrome.kill()
    }
    await server?.close()
    // Only our generated temporary directory can be removed, never a browser profile supplied by a user.
    assert.equal(dirname(resolve(temporary)), root)
    assert.ok(basename(temporary).startsWith('atuw-guest-browser-'))
    for (let attempt = 0; attempt < 5; attempt++) {
      try { await rm(temporary, { recursive: true, force: true }); break } catch (error) {
        if (attempt === 4) throw error
        await delay(200)
      }
    }
  }
  try {
    server = await createServer({
      configFile: false, envDir: false, logLevel: 'error', clearScreen: false,
      plugins: [react(), tailwindcss(), {
        name: 'isolated-navigation-stop',
        configureServer(testServer) {
          testServer.middlewares.use((request, response, next) => {
            if (request.url?.split('?')[0] !== '/__test-away') return next()
            response.writeHead(200, { 'Content-Type': 'text/html' })
            response.end('<!doctype html><title>Isolated navigation stop</title><p>Disposable navigation stop; no application or authentication runs here.</p>')
          })
        },
      }], cacheDir: join(temporary, 'vite-cache'),
      define: {
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://127.0.0.1:54321'),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('isolated-signed-out-guest-tests'),
      },
      server: { host: '127.0.0.1', port: 0, open: false, allowedHosts: ['atuw-insecure.test'] },
    })
    await server.listen()
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean)
    let executable
    for (const candidate of candidates) { try { await access(candidate); executable = candidate; break } catch { /* Try the next installed browser. */ } }
    if (!executable) throw new Error('Chrome/Chromium not found. Set CHROME_PATH to an installed browser executable.')
    chrome = spawn(executable, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(temporary, 'chrome')}`,
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-extensions',
      '--disable-client-side-phishing-detection', '--metrics-recording-only', '--window-size=1440,1100',
      '--host-resolver-rules=MAP atuw-insecure.test 127.0.0.1',
      'about:blank',
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    chrome.stderr.on('data', data => { stderr = (stderr + data).slice(-4000) })
    let launchError
    chrome.on('error', error => { launchError = error })
    let endpoint
    for (let attempt = 0; attempt < 150; attempt++) {
      if (launchError) throw launchError
      if (chrome.exitCode !== null) throw new Error(`Isolated Chrome exited: ${stderr}`)
      try {
        const [port, path] = (await readFile(join(temporary, 'chrome', 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/)
        endpoint = `ws://127.0.0.1:${port}${path}`
        break
      } catch { await delay(100) }
    }
    if (!endpoint) throw new Error(`Isolated Chrome did not start: ${stderr}`)
    const socket = new WebSocket(endpoint)
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
    protocol = new Protocol(socket)
    const { browserContextId } = await protocol.send('Target.createBrowserContext')
    async function page(path = '/', options = {}) {
      const pageOrigin = options.insecure ? origin.replace('127.0.0.1', 'atuw-insecure.test') : origin
      const { targetId } = await protocol.send('Target.createTarget', { url: 'about:blank', browserContextId: options.contextId || browserContextId })
      const { sessionId } = await protocol.send('Target.attachToTarget', { targetId, flatten: true })
      const send = (method, params) => protocol.send(method, params, sessionId)
      protocol.on(sessionId, 'Page.frameNavigated', event => {
        if (!event.frame.parentId) diagnostics.push({ targetId, type: 'navigation', url: event.frame.url, navigationType: event.type })
      })
      if (options.diagnostics) {
        await send('Runtime.addBinding', { name: '__atuwDiagnostic' })
        protocol.on(sessionId, 'Runtime.bindingCalled', event => {
          if (event.name === '__atuwDiagnostic') diagnostics.push({ targetId, ...JSON.parse(event.payload) })
        })
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(location.origin===${JSON.stringify(pageOrigin)}){
          const documentId=crypto.randomUUID(), held=new Set();
          const trace=(type,details={})=>window.__atuwDiagnostic(JSON.stringify({type,documentId,time:performance.now(),...details}));
          trace('document');
          if(navigator.locks) {
            const request=navigator.locks.request.bind(navigator.locks);
            navigator.locks.request=(name,...args)=>{
              const callback=args.pop();
              return request(name,...args,async lock=>{
                if(lock && name.startsWith('atuw-writer:')) {
                  held.add(name);trace('acquired',{name});
                  trace('native-owners',{owners:(await navigator.locks.query()).held.filter(entry=>entry.name===name)});
                }
                try{return await callback(lock)}finally{if(lock && name.startsWith('atuw-writer:')){held.delete(name);trace('released',{name});}}
              });
            };
          }
          const write=Storage.prototype.setItem;
          Storage.prototype.setItem=function(key,value){
            const result=write.call(this,key,value);
            if(this===localStorage && /^atuw:v2:guest:(tasks|notes|completions)$/.test(key)) trace('write',{key,held:[...held],items:JSON.parse(value).items});
            return result;
          };
          addEventListener('pagehide',event=>trace('pagehide',{held:[...held],persisted:event.persisted}));
          addEventListener('click',event=>trace('click',{label:event.target.closest('button,a')?.textContent?.trim(),modal:!!document.querySelector('dialog[open]')}),true);
        }` })
      }
      protocol.on(sessionId, 'Runtime.exceptionThrown', event => { errors.push(event.exceptionDetails.exception?.description || event.exceptionDetails.text) })
      let acceptNextDialog = false, closed = false
      protocol.on(sessionId, 'Page.javascriptDialogOpening', event => {
        alerts.push(event.message)
        const accepted = event.type === 'alert' || acceptNextDialog
        diagnostics.push({ targetId, type: 'native-dialog', message: event.message, accepted })
        void send('Page.handleJavaScriptDialog', { accept: accepted }).catch(error => { if (!closed) errors.push(error.message) })
        acceptNextDialog = false
      })
      protocol.on(sessionId, 'Fetch.requestPaused', event => {
        const url = new URL(event.request.url)
        const allowed = url.origin === pageOrigin
        if (!allowed) blocked.push(event.request.url)
        void send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
          requestId: event.requestId, ...(!allowed ? { errorReason: 'BlockedByClient' } : {}),
        }).catch(error => {
          if (closed) return
          // Reloads, lifecycle suspension and navigation can cancel a paused
          // request before CDP answers. An invalid ID means it no longer exists;
          // retain diagnostics without calling this an application exception.
          if (error.message === 'Invalid InterceptionId.') cancelledInterceptions.push(event.request.url)
          else errors.push(error.message)
        })
      })
      await send('Runtime.enable')
      await send('Page.enable')
      await send('Emulation.setDeviceMetricsOverride', { width: options.width || 1440, height: options.height || 1100, deviceScaleFactor: 1, mobile: options.mobile || false })
      if (options.timezone) await send('Emulation.setTimezoneOverride', { timezoneId: options.timezone })
      if (options.initScript) await send('Page.addScriptToEvaluateOnNewDocument', { source: options.initScript })
      await send('Network.enable')
      await send('Network.setBlockedURLs', { urls: ['https://*'] })
      await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
      const evaluate = async expression => {
        const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
      }
      const wait = async (expression, message = expression, timeout = 7000) => {
        const deadline = Date.now() + timeout
        while (Date.now() < deadline) {
          try { if (await evaluate(expression)) return } catch { /* Navigation may have replaced the execution context. */ }
          await delay(50)
        }
        throw new Error(`Browser assertion timed out: ${message}\n${await evaluate('document.body.innerText.slice(0,1600)').catch(() => '')}`)
      }
      const click = async expression => {
        await send('Page.bringToFront')
        await wait(`!!(${expression})`, `click target: ${expression}`)
        await evaluate(`(${expression}).scrollIntoView({block:'center',inline:'center',behavior:'instant'})`)
        // Focus/scroll and React layout can settle on different frames. Use a
        // real frame boundary before computing the physical pointer location.
        await evaluate(`new Promise(resolve=>{setTimeout(resolve,100);requestAnimationFrame(()=>requestAnimationFrame(resolve))})`)
        // A scrollIntoView may place a short midnight task beneath the grid's
        // sticky day header. Reveal it with ordinary scrolling before hit-testing.
        await evaluate(`(() => { const node=(${expression}); for(let parent=node?.parentElement;parent;parent=parent.parentElement) { if(parent.scrollHeight<=parent.clientHeight || !/auto|scroll/.test(getComputedStyle(parent).overflowY)) continue; const header=parent.querySelector('.sticky.top-0'); if(header && parent.scrollTop>0) { const distance=header.getBoundingClientRect().bottom-node.getBoundingClientRect().top+8; if(distance>0) parent.scrollTo({top:Math.max(0,parent.scrollTop-distance),behavior:'instant'}); } break; } })()`)
        try {
          await wait(`(() => { const node=(${expression}); if(!node) return false; const r=node.getBoundingClientRect(); const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return !!hit && (hit===node || node.contains(hit)); })()`, `click target is visible and unobstructed: ${expression}`)
        } catch (error) {
          const hit = await evaluate(`(() => { const node=(${expression}); const r=node?.getBoundingClientRect(); return { target:node?.outerHTML, rect:r?.toJSON(), hit:r?document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,700):null }; })()`)
          throw new Error(`${error.message}\nHit-test details: ${JSON.stringify(hit)}`, { cause: error })
        }
        const point = await evaluate(`(() => { const node = (${expression}); if (!node) throw new Error('Click target not found'); const r=node.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`)
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
        await evaluate(`new Promise(resolve=>{setTimeout(resolve,100);requestAnimationFrame(resolve)})`)
      }
      const fill = async (selector, value) => {
        await send('Page.bringToFront')
        await wait(`!!document.querySelector(${JSON.stringify(selector)})`)
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`)
        await send('Input.insertText', { text: value })
        await evaluate(`new Promise(resolve=>{setTimeout(resolve,100);requestAnimationFrame(resolve)})`)
      }
      const navigate = async destination => {
        await click(`Array.from(document.querySelectorAll('a')).find(node => node.getAttribute('href') === ${JSON.stringify(destination)} && node.getBoundingClientRect().width > 0)`)
        await wait(`location.pathname === ${JSON.stringify(destination)}`)
        const landmarks = { '/': `document.querySelector('input[placeholder="Record a thought..."]')`, '/schedule': `document.querySelector('[data-hour="0"]')`, '/settings': `document.querySelector('input[placeholder="What should we call you?"]')`, '/notes': `Array.from(document.querySelectorAll('h1')).find(n=>n.textContent.trim()==='Neural Notes')` }
        if (landmarks[destination]) await wait(`(${landmarks[destination]})?.getBoundingClientRect().width>0`, 'destination route has committed')
      }
      const api = {
        evaluate, wait, click, fill, navigate,
        screenshot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64'),
        diagnostics: () => evaluate(`(async()=>{const {dataEngine,workspaceAccess}=await import('/src/utils/appData.js'); const probe='atuw-diagnostic:'+crypto.randomUUID();const clientId=await navigator.locks.request(probe,async()=> (await navigator.locks.query()).held.find(lock=>lock.name===probe).clientId);return {clientId,owner:dataEngine.getOwner(),readOnly:dataEngine.status(dataEngine.getOwner()).readOnly,access:workspaceAccess.status(dataEngine.getOwner()),locks:await navigator.locks.query(),url:location.href};})()`),
        key: async (key, modifiers = 0) => {
          await send('Page.bringToFront')
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, modifiers, ...(key === 'Enter' ? { text: '\r' } : {}), windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9 }[key] })
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers })
        },
        dialogButton: label => click(`Array.from(document.querySelectorAll('dialog[open] button')).find(node => node.textContent.trim() === ${JSON.stringify(label)})`),
        requestEditing: async () => {
          await api.button('Make this tab editable')
          await wait(`!!document.querySelector('dialog[open]')`)
          await api.dialogButton('Switch editing here')
        },
        button: label => click(`Array.from(document.querySelectorAll('button')).find(node => node.textContent.trim() === ${JSON.stringify(label)} && !node.disabled && node.getBoundingClientRect().width > 0)`),
        text: (text, tag = 'span') => click(`(() => { const node=Array.from(document.querySelectorAll(${JSON.stringify(tag)})).find(node => node.textContent.trim() === ${JSON.stringify(text)} && node.getBoundingClientRect().width > 0); return node?.closest('.cursor-pointer') || node; })()`),
        reload: async () => {
          const wasWritable = await evaluate(`(async()=>{const {dataEngine}=await import('/src/utils/appData.js');const id=dataEngine.getOwner();return id!==undefined&&!dataEngine.status(id).readOnly})()`)
          const marker = await evaluate('window.__guestReloadMarker = crypto.randomUUID()')
          await send('Page.reload', { ignoreCache: true })
          await wait(`window.__guestReloadMarker !== ${JSON.stringify(marker)}`)
          await wait(`!!document.querySelector('a[href="/notes"]')`)
          await wait(`!document.body.innerText.includes('Loading account...')`)
          if (wasWritable) await wait(`(async()=>{const {dataEngine}=await import('/src/utils/appData.js');const id=dataEngine.getOwner();return id!==undefined&&!dataEngine.status(id).readOnly})()`, 'refreshed writer has reloaded current data before editing', 10000)
        },
        offline: offline => send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
        load: destination => send('Page.navigate', { url: pageOrigin + destination }),
        focus: () => send('Page.bringToFront'),
        confirmNext: accept => { acceptNextDialog = accept },
        suspend: () => send('Page.setWebLifecycleState', { state: 'frozen' }),
        resume: () => closed ? Promise.resolve() : send('Page.setWebLifecycleState', { state: 'active' }),
        close: async () => { if (!closed) { closed = true; await protocol.send('Target.closeTarget', { targetId }) } },
        stored: name => evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(`atuw:v2:guest:${name}`)}) || '{"items":[]}').items`),
      }
      await send('Page.navigate', { url: pageOrigin + path })
      await wait(`!!document.querySelector('a[href="/notes"]')`)
      await wait(`!document.body.innerText.includes('Loading account...')`)
      return api
    }
    return { page, context: async () => (await protocol.send('Target.createBrowserContext')).browserContextId,
      cleanup, errors, alerts, blocked, cancelledInterceptions, diagnostics, origin, browserVersion: await protocol.send('Browser.getVersion') }
  } catch (error) { await cleanup(); throw error }
}
