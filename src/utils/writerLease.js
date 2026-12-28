// Native Web Locks are the sole editing authority. Broadcast messages request
// voluntary cooperation; they never steal or release another document's lock.
export function createWriterLease(locks, onChange = () => {}, {
  channel, intent, secure = true, beforeYield = async () => {}, reload = async () => {},
  timeoutMs = 15000, uuid = () => globalThis.crypto?.randomUUID?.() || String(Math.random()), start,
} = {}) {
  const tabId = uuid()
  let owner, release, controller, active, expiry, pending, yielding
  let held = false, requesting = false, disposed = false
  let generation = 0, attempt = 0, phase = 'waiting', error = null, newest = 0
  let ready = !start
  let navigating = false
  if (start) void start.then(() => { ready = true; queue() }).catch(() => { error = 'Tab identity could not be initialized safely. Reload this tab.'; notify() })
  const scope = id => id ? 'user:' + id : 'guest'
  const isWritable = id => !disposed && owner === id && held && phase === 'editable'
  const supported = () => secure && typeof locks?.request === 'function'
  const notify = () => { if (!disposed) onChange() }
  const post = (type, transfer = active) => {
    try {
      if (!transfer || !channel) return false
      channel.postMessage({ ...transfer, type, from: tabId })
      return true
    } catch { return false }
  }
  const stopWait = () => { attempt++; controller?.abort(); requesting = false }
  const finish = result => { pending?.(result); pending = undefined }
  const clearTransfer = () => { clearTimeout(expiry); active = undefined }
  const current = run => !disposed && run === generation
  const liveIntent = transfer => {
    try {
      const saved = intent?.get(transfer.scope)
      return saved?.id === transfer.id && saved.target === transfer.target && saved.expires === transfer.expires
    } catch { return false }
  }
  const authoritative = async transfer => {
    if (!transfer || !liveIntent(transfer)) return false
    if (locks.query) {
      const snapshot = await locks.query()
      if (!snapshot.held.some(lock => lock.name === 'atuw-handoff:' + transfer.scope && lock.clientId === transfer.clientId)) return false
    }
    return liveIntent(transfer)
  }

  async function yieldWriter() {
    if (!held || yielding || !active || active.target === tabId) return
    const run = generation
    yielding = (async () => {
      try {
        const transfer = active
        if (!await authoritative(transfer)) { if (active?.id === transfer?.id) resume(); return }
        if (!current(run) || !held) return
        phase = 'yielding'
        notify() // Edit gate closes before draining any async operation.
        await beforeYield(owner)
        if (!current(run) || !held) return
        if (active && active.target !== tabId && active.expires > Date.now() && await authoritative(active)) {
          held = false
          phase = 'waiting'
          release?.()
          release = undefined
          post('released')
          notify()
        } else {
          if (active?.id === transfer.id) clearTransfer()
          await reload(owner)
          if (!current(run) || !held) return
          if (!active || active.target === tabId) { phase = 'editable'; notify() }
        }
      } catch {
        if (!current(run) || !held) return
        phase = 'yield-error'
        error = 'Pending work could not be verified safely. Editing remains paused in this tab. Keep it open and retry or reload it; no lock has been bypassed.'
        post('failed')
        notify()
      } finally {
        if (current(run)) yielding = undefined
        if (current(run) && held && phase === 'yielding' && active?.target !== tabId) void yieldWriter()
      }
    })()
    await yielding
  }

  function queue() {
    if (navigating || !ready || !supported() || disposed || owner === undefined || held || requesting || phase === 'load-error') return
    if (active && active.target !== tabId) return
    const run = generation, round = ++attempt
    controller = new AbortController()
    requesting = true
    phase = 'waiting'
    void locks.request('atuw-writer:' + scope(owner), { signal: controller.signal }, async lock => {
      if (!current(run) || round !== attempt || !lock) return
      requesting = false
      held = true
      phase = 'loading'
      const released = new Promise(resolve => { release = resolve })
      notify()
      try {
        const loaded = await Promise.race([Promise.resolve(reload(owner)).then(() => true), released.then(() => false)])
        if (!loaded || !current(run) || !held) return
        if (active && active.target !== tabId) void yieldWriter()
        else if (phase === 'loading') {
          phase = 'editable'
          error = null
          notify()
          if (active?.target === tabId) {
            post('claimed')
            clearTransfer()
            finish({ ok: true })
          }
        }
        await released
      } catch {
        if (!current(run)) return
        held = false
        phase = 'load-error'
        error = 'Current workspace data could not be loaded safely. Reload this tab before editing. The existing data has been preserved.'
        post('failed')
        finish({ ok: false, error })
        release?.()
        notify()
      }
    }).catch(cause => {
      if (!current(run) || round !== attempt || cause.name === 'AbortError') return
      requesting = false
      phase = 'load-error'
      error = 'Editing ownership could not be acquired safely. Reload this tab or use the current writable tab.'
      finish({ ok: false, error })
      notify()
    })
  }

  function resume() {
    clearTransfer()
    if (held && phase === 'yielding') {
      // The drain in progress will restore editing only after it settles.
    } else if (!held) queue()
    notify()
  }

  const receive = event => {
    const message = event.data
    if (navigating || disposed || !message || message.from === tabId || owner === undefined || message.scope !== scope(owner)) return
    if (message.type === 'request') {
      if (!supported() || !liveIntent(message) || message.expires <= Date.now() || message.started < newest) return
      if (active?.target === tabId && active.id !== message.id) return
      newest = message.started
      active = message
      clearTimeout(expiry)
      expiry = setTimeout(() => { if (active?.id === message.id) resume() }, Math.max(0, message.expires - Date.now()))
      if (!held) stopWait()
      else void yieldWriter()
      notify()
    } else if (active?.id === message.id) {
      if (message.type === 'failed') {
        if (active.target === tabId) finish({ ok: false, error: 'The writable tab could not preserve its pending work safely. Return to it and resolve the problem, then retry.' })
      } else if ((message.type === 'claimed' || message.type === 'cancelled') && message.from === active.target) resume()
    }
  }
  channel?.addEventListener('message', receive)

  function activate(id) {
    if (disposed) return
    if (owner !== id) {
      generation++
      if (active?.target === tabId) post('cancelled')
      finish({ ok: false, error: 'Workspace changed. Request editing again in the current workspace.' })
      clearTransfer()
      stopWait()
      release?.()
      release = undefined
      held = false
      yielding = undefined
      newest = 0
      owner = id
      phase = 'waiting'
      error = null
    }
    queue()
  }

  async function requestHandoff(id) {
    if (navigating) return { ok: false, error: 'This page is resuming. Reload it before requesting editing.' }
    if (disposed || id !== owner || id === undefined) return { ok: false, error: 'Workspace changed. Try again.' }
    if (!supported() || !channel || !intent) return { ok: false, error: 'Safe handoff is not supported by this browser or connection.' }
    if (isWritable(id)) return { ok: true }
    if (held) return { ok: false, error: 'This tab is still loading or preserving work. Wait for it to finish before requesting editing.' }
    if (pending) return { ok: false, error: 'An editing request is already in progress.' }
    const run = generation
    return locks.request('atuw-handoff:' + scope(id), { ifAvailable: true }, async arbitration => {
      if (!current(run) || owner !== id) return { ok: false, error: 'Workspace changed. Try again.' }
      if (!arbitration) {
        error = 'Another tab is requesting editing. Wait for it to finish; if it is suspended, bring that requesting tab to the foreground or close it, then retry. No lock was bypassed.'
        notify()
        return { ok: false, error }
      }
      if (isWritable(id)) return { ok: true }
      error = null
      const clientId = locks.query ? (await locks.query()).held.find(lock => lock.name === 'atuw-handoff:' + scope(id))?.clientId : undefined
      if (!current(run) || owner !== id) return { ok: false, error: 'Workspace changed. Try again.' }
      // The queued native writer may be granted during arbitration/query. Never
      // overwrite its loading/editable phase with a request to hand off to itself.
      if (held) return isWritable(id) ? { ok: true } : { ok: false, error: 'This tab is still loading current workspace data. Wait for it to finish.' }
      const transfer = { id: uuid(), target: tabId, scope: scope(id), clientId, started: Date.now(), expires: Date.now() + timeoutMs }
      try { intent.set(transfer.scope, transfer) } catch {
        error = 'The handoff request could not be saved safely. Check browser storage and retry; the writer has not been changed.'
        notify()
        return { ok: false, error }
      }
      active = transfer
      newest = transfer.started
      let timer, repeat
      const completed = new Promise(resolve => { pending = resolve })
      timer = setTimeout(() => finish({ ok: false, error: 'The writable tab did not complete a safe handoff. It may be suspended or unresponsive. Bring it to the foreground and retry, or close it after checking its saved work. No lock was bypassed.' }), timeoutMs)
      repeat = setInterval(() => { if (active?.id === transfer.id) post('request') }, 750)
      phase = 'waiting'
      queue()
      if (!post('request')) finish({ ok: false, error: 'The writable tab could not be contacted. Return to it and check its saved work, then retry or close it manually. No lock was bypassed.' })
      notify()
      try {
        const result = await completed
        if (!result.ok && current(run)) error = result.error
        return result
      } finally {
        clearTimeout(timer)
        clearInterval(repeat)
        try { intent.remove(transfer.scope, transfer.id) } catch { /* A stale record cannot authorize transfer without its native handoff lock. */ }
        if (current(run) && active?.id === transfer.id) { post('cancelled'); resume() }
        notify()
      }
    })
  }

  return {
    activate, isWritable, requestHandoff,
    suspendNavigation() {
      navigating = true
      generation++
      if (active?.target === tabId) post('cancelled')
      finish({ ok: false, error: 'This page is navigating. Return to it to request editing.' })
      clearTransfer(); stopWait()
      held = false; phase = 'waiting'; yielding = undefined
      release?.(); release = undefined
      notify()
    },
    resumeNavigation() { navigating = false; queue() },
    status(id) {
      const reason = !secure ? 'insecure' : !locks?.request ? 'unsupported' : phase === 'loading' ? 'loading' : phase === 'yielding' ? 'yielding' : phase === 'yield-error' || phase === 'load-error' ? 'error' : 'other-tab'
      return { reason, error, communication: !!channel && !!intent, requesting: !!pending, canRequest: owner === id && supported() && !!channel && !!intent && !isWritable(id) && !pending && reason === 'other-tab' && (!active || active.target === tabId) }
    },
    dispose() {
      if (active?.target === tabId) post('cancelled')
      disposed = true
      generation++
      finish({ ok: false, error: 'This tab closed before the handoff finished.' })
      clearTransfer()
      stopWait()
      release?.()
      held = false
      channel?.removeEventListener('message', receive)
      channel?.close()
    },
  }
}
