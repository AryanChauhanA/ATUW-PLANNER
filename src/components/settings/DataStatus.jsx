import { useSyncExternalStore } from 'react'
import { dataEngine } from '../../utils/appData'

export default function DataStatus() {
  useSyncExternalStore(dataEngine.subscribe, dataEngine.getVersion)
  const owner = dataEngine.getOwner()
  if (owner === undefined) return null
  const status = dataEngine.status(owner)
  if (!status.reset && !status.errors.length && !status.readOnly) return null
  return <div role="status" className="fixed bottom-2 left-2 right-2 z-[110] rounded-xl border border-border bg-surface p-3 text-sm text-primary">
    {status.readOnly ? 'This workspace is read-only in this tab. Close the writable tab to transfer editing here automatically. Your browser must support Web Locks.' : status.reset ? 'Reset incomplete. This workspace is paused; retry reset in Settings.' : 'Cloud sync is unavailable. Your changes remain saved on this device and will retry.'}
    {' '}<a className="underline" href="/settings">Open Settings</a>
  </div>
}
