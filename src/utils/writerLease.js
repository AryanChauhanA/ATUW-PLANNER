// One writable tab per workspace prevents localStorage read/modify/write races.
// Other tabs can display the same scoped cache and take over after the writer closes.
export function createWriterLease(locks, onChange = () => {}) {
  let owner
  let held = false
  let requesting = false
  let generation = 0
  let release
  let controller
  const isWritable = id => owner === id && held
  function activate(id) {
    if (owner === id && (held || requesting)) return
    if (owner !== id) {
      generation++
      controller?.abort()
      release?.()
      release = undefined
      held = false
      requesting = false
      owner = id
    }
    if (id === undefined || !locks) { onChange(); return }
    const run = generation
    controller = new AbortController()
    requesting = true
    // Stay queued while another tab writes. A focus event or polling timer is not
    // guaranteed when that tab closes, but Web Locks grants this wait immediately.
    void locks.request(`atuw-writer:${id ? `user:${id}` : 'guest'}`, { signal: controller.signal }, async lock => {
      if (run !== generation) return
      requesting = false
      if (!lock) return
      held = true
      const released = new Promise(resolve => { release = resolve })
      onChange()
      await released
    }).catch(() => { if (run === generation) { requesting = false; held = false; onChange() } })
  }
  return { activate, isWritable, dispose() { generation++; controller?.abort(); release?.(); held = false } }
}
