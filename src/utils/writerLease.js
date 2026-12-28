// One writable tab per workspace prevents localStorage read/modify/write races.
// Other tabs can display the same scoped cache and take over after the writer closes.
export function createWriterLease(locks, onChange = () => {}) {
  let owner
  let held = false
  let requesting = false
  let generation = 0
  let release
  const isWritable = id => owner === id && held
  function activate(id) {
    if (owner === id && (held || requesting)) return
    if (owner !== id) {
      generation++
      release?.()
      release = undefined
      held = false
      requesting = false
      owner = id
    }
    if (id === undefined || !locks) { onChange(); return }
    const run = generation
    requesting = true
    void locks.request(`atuw-writer:${id ? `user:${id}` : 'guest'}`, { ifAvailable: true }, async lock => {
      if (run !== generation) return
      requesting = false
      if (!lock) { onChange(); return }
      held = true
      const released = new Promise(resolve => { release = resolve })
      onChange()
      await released
    }).catch(() => { if (run === generation) { requesting = false; held = false; onChange() } })
  }
  return { activate, isWritable, dispose() { generation++; release?.(); held = false } }
}
