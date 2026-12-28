import { useEffect, useSyncExternalStore } from 'react'
import { dataEngine } from '../utils/appData'

export function useOwnedData(name) {
  useSyncExternalStore(dataEngine.subscribe, dataEngine.getVersion)
  const ownerId = dataEngine.getOwner()
  const authVersion = dataEngine.getAuthVersion()
  const epoch = ownerId === undefined ? undefined : dataEngine.getEpoch(ownerId)
  const items = ownerId === undefined ? [] : dataEngine.read(name, ownerId)
  useEffect(() => {
    if (ownerId !== undefined) void dataEngine.refresh(name, ownerId)
  }, [name, ownerId, authVersion])
  const assertCurrent = () => dataEngine.assertOwner(ownerId, { auth: authVersion, epoch })
  const reportFailure = work => {
    try { work(); return true } catch (error) {
      window.alert(error.message || 'Changes could not be saved on this device.')
      return false
    }
  }
  const save = (next, changed = [], removed = []) => reportFailure(() => {
    assertCurrent()
    dataEngine.save(name, ownerId, next, changed, removed)
    if (ownerId) void dataEngine.sync(name, ownerId)
  })
  const change = item => reportFailure(() => {
    assertCurrent()
    dataEngine.change(name, ownerId, item)
    if (ownerId) void dataEngine.sync(name, ownerId)
  })
  const update = updater => {
    let result = false
    reportFailure(() => {
      assertCurrent()
      const before = dataEngine.read(name, ownerId)
      const next = updater(before)
      const changed = next.filter(item => JSON.stringify(item) !== JSON.stringify(before.find(old => old.id === item.id))).map(item => item.id)
      const removed = before.filter(item => !next.some(current => current.id === item.id)).map(item => item.id)
      result = save(next, changed, removed)
    })
    return result
  }
  return { ownerId, items, save, change, update, assertCurrent, ready: ownerId !== undefined }
}
