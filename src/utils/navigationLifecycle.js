// Navigation and BFCache restoration share the same ownership rules. Verify the
// actual SDK session before revealing a cached account or opening any edit gate.
export function createNavigationLifecycle({ engine, writer, returns, getSession, activate, timeoutMs = 12000 }) {
  let paused = false, error = ''
  let generation = 0, authRevision = 0
  return {
    paused: () => paused,
    getError: () => error,
    authChanged() { authRevision++ },
    depart() {
      generation++
      paused = true
      const id = engine.getOwner()
      if (writer.isWritable(id)) returns.reserve(id)
      writer.suspendNavigation()
      engine.suspendNavigation()
      engine.setOwner(undefined) // A cached document must not reveal a former account.
      returns.leave()
    },
    async restore(event) {
      if (!event.persisted) return
      const run = ++generation
      try {
        await returns.fromPageCache()
        if (run !== generation) return
        let result
        for (let attempt = 0; attempt < 3; attempt++) {
          const revision = authRevision
          let timer
          try {
            result = await Promise.race([getSession(), new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('Account restoration timed out.')), timeoutMs)
            })])
          } finally { clearTimeout(timer) }
          if (run !== generation) return
          if (result.error) throw result.error
          if (revision === authRevision) break
          if (attempt === 2) throw new Error('Session changed repeatedly during restoration.')
        }
        paused = false; error = ''
        activate(result.data.session, true)
        engine.resumeNavigation()
        writer.resumeNavigation()
        const id = engine.getOwner()
        void returns.claim(id, () => writer.requestHandoff(id))
      } catch {
        if (run !== generation) return
        paused = true
        error = 'Could not restore your account safely. Reload this tab to retry.'
        writer.suspendNavigation()
        engine.suspendNavigation()
        engine.setOwner(undefined)
        returns.leave()
        engine.notifyExternal()
      }
    },
  }
}
