import { createDataEngine } from '../src/utils/dataEngine.js'

export function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

export function harness(options = {}) {
  const state = {
    user: 'A', online: true, tables: new Map(), storage: new Map(), calls: [],
    failures: new Map(), waits: new Map(), quota: false, authError: null,
  }
  const storage = {
    getItem: key => state.storage.get(key) ?? null,
    setItem: (key, value) => { if (state.quota) throw new Error('Quota exceeded'); state.storage.set(key, value) },
    removeItem: key => state.storage.delete(key),
  }
  const table = name => {
    if (!state.tables.has(name)) state.tables.set(name, new Map())
    return state.tables.get(name)
  }
  const client = {
    auth: { getSession: async () => ({ data: { session: state.user ? { user: { id: state.user } } : null }, error: state.authError }) },
    from(name) {
      function query(op, payload) {
        const filters = []
        let signal
        const builder = {
          eq: (field, value) => { filters.push(row => row[field] === value); return builder },
          in: (field, ids) => { filters.push(row => ids.includes(row[field])); return builder },
          abortSignal: value => { signal = value; return builder },
          then(resolve, reject) { return execute().then(resolve, reject) },
        }
        async function execute() {
          state.calls.push({ table: name, op, payload: structuredClone(payload), user: state.user })
          const matches = [...table(name).values()].filter(row => filters.every(filter => filter(row)))
          const snapshot = structuredClone(matches)
          const wait = state.waits.get(`${op}:${name}`)
          if (wait) {
            if (signal) await Promise.race([wait(), new Promise((_, reject) => {
              signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
            })])
            else await wait()
          }
          if (!state.online) return { error: { message: 'offline' }, status: 503 }
          const failure = state.failures.get(`${op}:${name}`)
          if (failure && failure.remaining > 0) {
            failure.remaining--
            return { error: { message: failure.message || 'request failed' }, status: failure.status || 503 }
          }
          if (op === 'select') return { data: snapshot, error: null }
          if (op === 'upsert') {
            for (const row of Array.isArray(payload) ? payload : [payload]) {
              const id = name === 'user_settings' ? row.user_id : row.id
              const previous = table(name).get(id)
              if (previous && previous.user_id !== row.user_id) return { error: { message: 'ownership violation' }, status: 403 }
              table(name).set(id, { ...previous, ...structuredClone(row) })
            }
          }
          if (op === 'delete') matches.forEach(row => table(name).delete(name === 'user_settings' ? row.user_id : row.id))
          return { data: null, error: null }
        }
        return builder
      }
      return { select: () => query('select'), upsert: rows => query('upsert', rows), delete: () => query('delete') }
    },
  }
  let serial = 0
  const dependencies = { client, storage, sleep: async () => {}, uuid: () => `new-${++serial}`, ...options }
  const engine = createDataEngine(dependencies)
  engine.setOwner('A')
  return {
    state, storage, client, table, engine,
    switchTo(id) { state.user = id; engine.setOwner(id) },
    restart() { const fresh = createDataEngine(dependencies); fresh.setOwner(state.user); return fresh },
    pause(operation, name) {
      const entered = deferred(), release = deferred()
      state.waits.set(`${operation}:${name}`, () => { entered.resolve(); return release.promise })
      return { entered: entered.promise, release: () => { state.waits.delete(`${operation}:${name}`); release.resolve() } }
    },
  }
}

export const note = (id = 'n1', content = 'local') => ({ id, title: 'Note', content, parentId: null })
export const task = (id = 't1') => ({ id, title: 'Task', day: 'Mon', hour: 9, duration: 60, isRoutine: true })
export const completion = (taskId, done = true) => ({ id: JSON.stringify(['2026-12-28', taskId]), date: '2026-12-28', taskId, done })
