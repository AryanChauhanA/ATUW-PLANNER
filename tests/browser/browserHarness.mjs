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
  const errors = [], alerts = [], blocked = []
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
      plugins: [react(), tailwindcss()], cacheDir: join(temporary, 'vite-cache'),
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
      protocol.on(sessionId, 'Runtime.exceptionThrown', event => { errors.push(event.exceptionDetails.exception?.description || event.exceptionDetails.text) })
      let acceptNextDialog = true
      protocol.on(sessionId, 'Page.javascriptDialogOpening', event => {
        alerts.push(event.message)
        void send('Page.handleJavaScriptDialog', { accept: acceptNextDialog }).catch(error => errors.push(error.message))
        acceptNextDialog = true
      })
      protocol.on(sessionId, 'Fetch.requestPaused', event => {
        const url = new URL(event.request.url)
        const allowed = url.origin === pageOrigin
        if (!allowed) blocked.push(event.request.url)
        void send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
          requestId: event.requestId, ...(!allowed ? { errorReason: 'BlockedByClient' } : {}),
        }).catch(error => errors.push(error.message))
      })
      await send('Runtime.enable')
      await send('Page.enable')
      await send('Emulation.setDeviceMetricsOverride', { width: options.width || 1440, height: options.height || 1100, deviceScaleFactor: 1, mobile: options.mobile || false })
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
        await delay(50)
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
      }
      const fill = async (selector, value) => {
        await send('Page.bringToFront')
        await wait(`!!document.querySelector(${JSON.stringify(selector)})`)
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`)
        await send('Input.insertText', { text: value })
      }
      const navigate = async destination => {
        await click(`Array.from(document.querySelectorAll('a')).find(node => node.getAttribute('href') === ${JSON.stringify(destination)} && node.getBoundingClientRect().width > 0)`)
        await wait(`location.pathname === ${JSON.stringify(destination)}`)
      }
      let closed = false
      const api = {
        evaluate, wait, click, fill, navigate,
        button: label => click(`Array.from(document.querySelectorAll('button')).find(node => node.textContent.trim() === ${JSON.stringify(label)} && node.getBoundingClientRect().width > 0)`),
        text: (text, tag = 'span') => click(`(() => { const node=Array.from(document.querySelectorAll(${JSON.stringify(tag)})).find(node => node.textContent.trim() === ${JSON.stringify(text)} && node.getBoundingClientRect().width > 0); return node?.closest('.cursor-pointer') || node; })()`),
        reload: async () => {
          const marker = await evaluate('window.__guestReloadMarker = crypto.randomUUID()')
          await send('Page.reload', { ignoreCache: true })
          await wait(`window.__guestReloadMarker !== ${JSON.stringify(marker)}`)
          await wait(`!!document.querySelector('a[href="/notes"]')`)
          await wait(`!document.body.innerText.includes('Loading account...')`)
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
      cleanup, errors, alerts, blocked, origin, browserVersion: await protocol.send('Browser.getVersion') }
  } catch (error) { await cleanup(); throw error }
}
