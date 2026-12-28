import { definitions, historyItems, settingsItems, toHistory } from './dataModel.js'

const dictionary = entries => Object.assign(Object.create(null), entries)
const empty = () => ({ items: [], pending: dictionary(), deleted: dictionary(), imports: dictionary() })
const scope = id => id ? `user:${id}` : 'guest'
const names = Object.keys(definitions)

// Dependencies are injected so tests never need a browser, credentials, or a network.
export function createDataEngine({ client, storage, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  uuid = () => crypto.randomUUID(), locks, timeoutMs = 12000, writeAccess = () => true, writeError }) {
  let owner
  let account = null
  let authVersion = 0
  let initialized = null
  let version = 0
  const listeners = new Set()
  const queues = new Map()
  const errors = new Map()
  const operations = new Map()
  const initializations = new Map()
  const requests = new Set()
  const navigationWaits = new Set()
  const lockWaits = new Set()
  let suspended = false
  const key = (name, id) => `atuw:v2:${scope(id)}:${name}`
  const controlKey = id => key('control', id)
  const parse = (entry, fallback) => {
    const raw = storage.getItem(entry)
    if (raw === null) return fallback
    try { return JSON.parse(raw) } catch { throw new Error(`Unreadable saved data: ${entry}. The original has been preserved.`) }
  }
  const control = id => parse(controlKey(id), { epoch: 0, reset: null })
  const emit = () => { version++; listeners.forEach(listener => listener()) }
  const write = (name, id, value) => { storage.setItem(key(name, id), JSON.stringify(value)); emit() }
  const setControl = (id, value) => { storage.setItem(controlKey(id), JSON.stringify(value)); emit() }

  function readState(name, id) {
    const saved = parse(key(name, id), null)
    if (saved) {
      if (!Array.isArray(saved.items) || !saved.pending || !saved.deleted || !saved.imports) throw new Error(`Invalid ${name} cache; original preserved.`)
      return { ...saved, pending: dictionary(saved.pending), deleted: dictionary(saved.deleted), imports: dictionary(saved.imports) }
    }
    const state = empty()
    // Only the checkpoint's explicitly scoped caches have known ownership.
    const base = definitions[name].legacy
    if (base && name !== 'snapshots') {
      const items = parse(`${base}:${id || 'guest'}`, [])
      if (!Array.isArray(items)) throw new Error(`Invalid scoped ${name} cache; original preserved.`)
      state.items = items
      if (id) {
        parse(`${base}:pending:${id}`, []).forEach(itemId => { state.pending[itemId] = uuid() })
        parse(`${base}:deleted:${id}`, []).forEach(itemId => { state.deleted[itemId] = uuid() })
      }
    }
    // An empty envelope also prevents old scoped backups returning after reset.
    if (!suspended && writeAccess(id)) storage.setItem(key(name, id), JSON.stringify(state))
    return state
  }

  function check(id, ticket) {
    if (id === undefined || owner !== id || (ticket && ticket.auth !== authVersion)) throw new Error('Account changed; operation stopped.')
    if (suspended) throw new Error('This workspace is paused while the page is navigating. Return to this page before editing.')
    if (!writeAccess(id)) throw new Error(writeError?.(id) || 'This workspace is read-only in this tab. Use Make this tab editable to request a safe handoff.')
    const state = control(id)
    if (state.reset || (ticket && ticket.epoch !== state.epoch)) throw new Error('Reset pending. Retry reset before editing or syncing this workspace.')
  }
  const ticketFor = id => { check(id); return { auth: authVersion, epoch: control(id).epoch } }
  const sessionCheck = async (id, ticket) => {
    check(id, ticket)
    if (id) {
      const { data, error } = await client.auth.getSession()
      if (error) throw error
      if (data.session?.user?.id !== id) throw new Error('Account changed; operation stopped.')
      check(id, ticket)
    }
  }

  const enqueue = (id, work) => {
    const run = async () => {
      if (suspended) throw new Error('This workspace is paused while the page is navigating.')
      if (!locks) return work()
      const controller = new AbortController()
      lockWaits.add(controller)
      try { return await locks.request(`atuw-data:${scope(id)}`, { signal: controller.signal }, work) }
      finally { lockWaits.delete(controller) }
    }
    const next = (queues.get(id) || Promise.resolve()).catch(() => {}).then(run)
    queues.set(id, next)
    next.finally(() => { if (queues.get(id) === next) queues.delete(id) }).catch(() => {})
    return next
  }

  // Abort timed-out requests and stop this batch; never launch a retry while a request is unsettled.
  async function request(makeRequest, id, ticket, guard = sessionCheck) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await guard(id, ticket)
      if (suspended) throw new Error('This workspace is paused while the page is navigating.')
      const controller = new AbortController()
      requests.add(controller)
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let result
      try {
        let query = makeRequest()
        if (query.abortSignal) query = query.abortSignal(controller.signal)
        try { result = await query } catch (error) { result = { error } }
      } finally { clearTimeout(timer); requests.delete(controller) }
      await guard(id, ticket)
      if (!result.error) return result.data
      const error = result.error
      const status = Number(result.status || error.status)
      const retryable = !status || status === 408 || status === 429 || status >= 500
      if (controller.signal.aborted || !retryable || attempt === 2) throw error
      let cancel
      try {
        await Promise.race([sleep(250 * 2 ** attempt), new Promise((_, reject) => {
          cancel = () => reject(new Error('This workspace is paused while the page is navigating.'))
          navigationWaits.add(cancel)
        })])
      } finally { navigationWaits.delete(cancel) }
    }
  }

  function save(name, id, next, changed = [], removed = []) {
    check(id)
    const state = readState(name, id)
    state.items = next
    changed.forEach(itemId => { state.pending[itemId] = uuid(); delete state.deleted[itemId] })
    removed.forEach(itemId => { delete state.pending[itemId]; state.deleted[itemId] = uuid() })
    // Cache and outbox are one atomic localStorage write.
    write(name, id, state)
  }

  function change(name, id, item) {
    const items = readState(name, id).items
    save(name, id, [...items.filter(old => old.id !== item.id), item], [item.id])
  }

  async function pull(name, id, ticket) {
    const definition = definitions[name]
    const data = await request(() => client.from(definition.table).select('*').eq('user_id', id), id, ticket)
    const state = readState(name, id)
    let remote
    if (definition.column) {
      const value = data?.[0]?.[definition.column] || {}
      remote = name === 'completions' ? historyItems(value) : settingsItems(value)
    } else remote = (data || []).map(definition.decode)
    const merged = new Map(remote.map(item => [item.id, item]))
    state.items.filter(item => state.pending[item.id]).forEach(item => merged.set(item.id, item))
    state.items = [...merged.values()].filter(item => !state.deleted[item.id])
    check(id, ticket)
    write(name, id, state)
  }

  async function push(name, id, ticket) {
    const definition = definitions[name]
    const state = readState(name, id)
    const sent = { ...state.pending }
    const changed = state.items.filter(item => sent[item.id])
    if (changed.length) {
      if (definition.column) {
        // Merge only dirty settings/completions into the latest profile, not a stale whole object.
        const data = await request(() => client.from('user_settings').select('*').eq('user_id', id), id, ticket)
        const remote = data?.[0]?.[definition.column] || {}
        let value
        if (name === 'settings') value = { ...remote, ...Object.fromEntries(changed.map(item => [item.id, item.value])) }
        else {
          const merged = new Map(historyItems(remote).map(item => [item.id, item]))
          changed.forEach(item => merged.set(item.id, item))
          value = toHistory([...merged.values()])
        }
        await request(() => client.from('user_settings').upsert({ user_id: id, [definition.column]: value }, { onConflict: 'user_id' }), id, ticket)
      } else {
        await request(() => client.from(definition.table).upsert(changed.map(item => definition.encode(item, id)), { onConflict: 'id' }), id, ticket)
      }
      const latest = readState(name, id)
      changed.forEach(item => { if (latest.pending[item.id] === sent[item.id]) delete latest.pending[item.id] })
      write(name, id, latest)
    }
    const tombstones = { ...readState(name, id).deleted }
    const ids = Object.keys(tombstones)
    if (ids.length && !definition.column) {
      await request(() => client.from(definition.table).delete().eq('user_id', id).in('id', ids), id, ticket)
      const latest = readState(name, id)
      ids.forEach(itemId => { if (latest.deleted[itemId] === tombstones[itemId]) delete latest.deleted[itemId] })
      write(name, id, latest)
    }
  }

  function operate(name, id, mode) {
    let ticket
    try { ticket = ticketFor(id) } catch (error) { return Promise.resolve({ ok: false, error }) }
    if (!id) return Promise.resolve({ ok: true })
    const operationKey = `${scope(id)}:${name}:${mode}:${ticket.auth}:${ticket.epoch}`
    if (operations.has(operationKey)) return operations.get(operationKey)
    const operation = enqueue(id, async () => {
      try {
        await sessionCheck(id, ticket)
        if (mode !== 'load') await push(name, id, ticket)
        if (mode !== 'sync') await pull(name, id, ticket)
        if (errors.delete(`${scope(id)}:${name}`)) emit()
        return { ok: true }
      } catch (error) {
        errors.set(`${scope(id)}:${name}`, error.message || String(error))
        emit()
        return { ok: false, error }
      }
    }).catch(error => {
      errors.set(`${scope(id)}:${name}`, error.message || String(error))
      emit()
      return { ok: false, error }
    })
    operations.set(operationKey, operation)
    operation.finally(() => operations.delete(operationKey)).catch(() => {})
    return operation
  }

  // Legacy keys were shared by signed-in and guest users. Preserve a separate immutable recovery copy.
  function preserveLegacy() {
    const archiveKey = 'atuw:v2:legacy-recovery'
    if (storage.getItem(archiveKey) !== null) return
    const keys = ['atuw_tasks', 'atuw_neural_notes', 'atuw_schedule_history', 'atuw_history',
      'atuw_username', 'atuw_strict', 'atuw_audio', 'atuw_weekstart', 'atuw_timeformat',
      'atuw_defaultblock', 'atuw_accent', 'atuw_aistyle']
    const originals = Object.fromEntries(keys.map(entry => [entry, storage.getItem(entry)]).filter(([, value]) => value !== null))
    storage.setItem(archiveKey, JSON.stringify(originals))
  }

  function guestImportOffer(id) {
    if (!id || owner !== id) return null
    const records = {}
    for (const name of ['tasks', 'notes']) {
      const guest = readState(name, null)
      const imported = readState(name, id).imports.guest || {}
      records[name] = guest.items.filter(item => !Object.hasOwn(imported, item.id)).map(item => ({
        id: item.id, revision: guest.pending[item.id] || JSON.stringify(item),
      })).sort((a, b) => a.id.localeCompare(b.id))
    }
    const tokens = Object.entries(records).flatMap(([name, items]) => items.map(item => JSON.stringify([name, item.id, item.revision])))
    if (!tokens.length) return null
    const dismissed = parse(key('guest-import-dismissal', id), { tokens: [] }).tokens
    return {
      ownerId: id, auth: authVersion, epoch: control(id).epoch,
      destination: account?.email || id, tasks: records.tasks.length, notes: records.notes.length,
      version: JSON.stringify(tokens), tokens, hasNewData: tokens.some(token => !dismissed.includes(token)),
    }
  }

  function legacyRecoveryOffer(id) {
    if (id === undefined || owner !== id) return null
    try {
      // Match importData's immutable recovery source. Before the first archive,
      // inspect the original keys without creating, changing or deleting them.
      const archived = parse('atuw:v2:legacy-recovery', null)
      if (storage.getItem('atuw:v2:legacy-recovery') !== null && (!archived || typeof archived !== 'object' || Array.isArray(archived))) return null
      const counts = {}
      for (const name of ['tasks', 'notes']) {
        const base = definitions[name].legacy
        const raw = JSON.parse((archived ? archived[base] : storage.getItem(base)) || '[]')
        if (!Array.isArray(raw) || raw.some(item => !item || typeof item.id !== 'string')) return null
        if (new Set(raw.map(item => item.id)).size !== raw.length) return null
        const destination = parse(key(name, id), null)
        const imported = destination?.imports?.legacy || {}
        counts[name] = raw.filter(item => !Object.hasOwn(imported, item.id)).length
      }
      return counts.tasks || counts.notes ? counts : null
    } catch { return null }
  }

  function assertGuestOffer(offer) {
    if (!offer?.ownerId) throw new Error('Sign in before importing guest data.')
    check(offer.ownerId, offer)
    if (guestImportOffer(offer.ownerId)?.version !== offer.version) throw new Error('Guest data changed. Review the updated counts before continuing.')
  }

  function dismissGuestOffer(offer) {
    assertGuestOffer(offer)
    const entry = key('guest-import-dismissal', offer.ownerId)
    const previous = parse(entry, { tokens: [] })
    storage.setItem(entry, JSON.stringify({ tokens: [...new Set([...previous.tokens, ...offer.tokens])] }))
    emit()
  }

  function importData(id, source, expectedOffer) {
    const ticket = ticketFor(id)
    if (expectedOffer) {
      if (source !== 'guest' || expectedOffer.ownerId !== id) throw new Error('Import destination changed.')
      assertGuestOffer(expectedOffer)
    }
    if (!['guest', 'legacy'].includes(source) || (!id && source === 'guest')) throw new Error('Invalid import destination.')
    preserveLegacy()
    const originals = parse('atuw:v2:legacy-recovery', {})
    const imported = {}
    const sources = {}
    // Validate both sources before starting the copy. Originals and existing records stay intact on bad input.
    for (const name of ['tasks', 'notes']) {
      const raw = source === 'guest' ? readState(name, null).items : JSON.parse(originals[definitions[name].legacy] || '[]')
      if (!Array.isArray(raw) || raw.some(item => !item || typeof item.id !== 'string')) throw new Error(`Invalid legacy ${name}; original preserved.`)
      if (new Set(raw.map(item => item.id)).size !== raw.length) throw new Error(`Duplicate legacy ${name} IDs require review; original preserved.`)
      sources[name] = raw
    }
    for (const name of ['tasks', 'notes']) {
      check(id, ticket)
      const raw = sources[name]
      const state = readState(name, id)
      const mapping = dictionary(state.imports[source])
      const reserved = new Set([...state.items.map(item => item.id), ...Object.keys(state.deleted),
        ...Object.values(state.imports).flatMap(previous => Object.values(previous))])
      raw.forEach(item => {
        if (mapping[item.id]) return
        let fresh
        for (let attempt = 0; attempt < 10; attempt++) {
          const candidate = uuid()
          if (!reserved.has(candidate)) { fresh = candidate; break }
        }
        if (!fresh) throw new Error('Could not allocate a fresh import ID. No original was changed; retry import.')
        mapping[item.id] = fresh
        reserved.add(fresh)
      })
      const copied = raw.filter(item => !Object.hasOwn(state.imports[source] || {}, item.id)).map(item => ({
        ...item, id: mapping[item.id],
        ...(name === 'tasks' && source === 'guest' ? { completed: false } : {}),
        ...(name === 'notes' ? { parentId: item.parentId ? mapping[item.parentId] || null : null } : {}),
      }))
      if (name === 'notes') {
        const available = new Set([...state.items, ...copied].map(item => item.id))
        copied.forEach(item => { if (item.parentId && !available.has(item.parentId)) item.parentId = null })
      }
      copied.forEach(item => { state.pending[item.id] = uuid() })
      state.items.push(...copied)
      state.imports[source] = mapping
      write(name, id, state)
      imported[name] = copied.length
    }
    check(id, ticket)
    return imported
  }

  function initializeAccount(id) {
    let ticket
    try { ticket = ticketFor(id) } catch (error) { return Promise.resolve({ ok: false, error }) }
    if (!id) return Promise.resolve({ ok: false })
    const stamp = JSON.stringify([id, ticket.auth, ticket.epoch])
    if (initializations.has(stamp)) return initializations.get(stamp)
    const work = Promise.all(names.map(name => operate(name, id, 'refresh'))).then(results => {
      check(id, ticket)
      if (results.some(result => !result.ok)) return { ok: false }
      if (initialized !== stamp) { initialized = stamp; emit() }
      return { ok: true }
    }).catch(error => ({ ok: false, error }))
    initializations.set(stamp, work)
    work.finally(() => initializations.delete(stamp)).catch(() => {})
    return work
  }

  async function reset(id, onlyTasks = false) {
    if (suspended) throw new Error('This workspace is paused while the page is navigating.')
    if (id === undefined || owner !== id) throw new Error('Account changed; operation stopped.')
    if (!writeAccess(id)) throw new Error('Reset must run in the writable tab for this workspace.')
    const previous = control(id)
    const resources = [...new Set([...(previous.reset?.resources || []), ...(onlyTasks ? ['tasks'] : names)])]
    const resetAuth = authVersion
    const token = { epoch: previous.epoch + 1, reset: { resources } }
    setControl(id, token) // Immediately invalidate pulls and freeze writes, including in other tabs.
    return enqueue(id, async () => {
      const guard = async () => {
        if (owner !== id || authVersion !== resetAuth || !writeAccess(id) || control(id).epoch !== token.epoch) throw new Error('Account changed or another reset started. Retry reset.')
        if (id) {
          const { data, error } = await client.auth.getSession()
          if (error) throw error
          if (data.session?.user?.id !== id) throw new Error('Account changed. Sign back in and retry reset.')
        }
      }
      try {
        await guard()
        if (id) {
          const tables = [...new Set(resources.map(name => definitions[name].table))]
          for (const table of tables) {
            await request(() => client.from(table).delete().eq('user_id', id), id, null, guard)
          }
        }
        await guard()
        resources.forEach(name => {
          const old = readState(name, id)
          write(name, id, { ...empty(), imports: old.imports })
          // Checkpoint backups belong only to this scope. Legacy originals remain untouched.
          const base = definitions[name].legacy
          if (base && name !== 'snapshots') {
            storage.removeItem(`${base}:${id || 'guest'}`)
            if (id) { storage.removeItem(`${base}:pending:${id}`); storage.removeItem(`${base}:deleted:${id}`) }
          }
          errors.delete(`${scope(id)}:${name}`)
        })
        setControl(id, { epoch: token.epoch, reset: null })
      } catch (error) {
        throw new Error(`Reset incomplete. Remaining local data is retained and synchronization is paused for this workspace. Retry reset. ${error.message || error}`, { cause: error })
      }
    })
  }

  async function settleWorkspace(id) {
    const auth = authVersion
    // Joining this queue also takes the cross-tab data lock. No network calls or
    // pending markers are discarded: outstanding work settles before validation.
    await enqueue(id, () => {
      if (owner !== id || auth !== authVersion) throw new Error('Workspace changed during handoff.')
      names.forEach(name => readState(name, id))
      emit()
    })
  }

  return {
    read: (name, id) => readState(name, id).items,
    save, change, importData, preserveLegacy, reset, initializeAccount, settleWorkspace,
    guestImportOffer, assertGuestOffer, dismissGuestOffer, legacyRecoveryOffer,
    load: (name, id) => operate(name, id, 'load'),
    sync: (name, id) => operate(name, id, 'sync'),
    refresh: (name, id) => operate(name, id, 'refresh'),
    setOwner(id, identity) {
      const metadata = identity?.user_metadata
      const name = [metadata?.full_name, metadata?.name].find(value => typeof value === 'string' && value.trim())?.trim() || ''
      const destination = id ? { id, email: identity?.email || id, name } : null
      const changed = owner !== id || account?.email !== destination?.email || account?.name !== destination?.name
      if (owner !== id) { owner = id; authVersion++; initialized = null }
      account = destination
      if (changed) emit()
    },
    getOwner: () => owner,
    suspendNavigation() {
      suspended = true
      authVersion++ // Invalidate stale responses, editor callbacks and reset guards.
      initialized = null
      requests.forEach(controller => controller.abort())
      lockWaits.forEach(controller => controller.abort())
      navigationWaits.forEach(cancel => cancel())
      emit()
    },
    resumeNavigation() { suspended = false; emit() },
    getAccountName: () => account?.name || '',
    getAccountEmail: () => account?.email || '',
    getAuthVersion: () => authVersion,
    getEpoch: id => control(id).epoch,
    getVersion: () => version,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    notifyExternal: emit,
    status(id) { return {
      initialized: !!id && owner === id && initialized === JSON.stringify([id, authVersion, control(id).epoch]),
      readOnly: !writeAccess(id), reset: control(id).reset,
      errors: names.map(name => errors.get(`${scope(id)}:${name}`)).filter(Boolean),
    } },
    assertOwner: (id, ticket) => check(id, ticket),
  }
}
