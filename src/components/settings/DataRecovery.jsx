import { useState } from 'react'
import { useOwnedData } from '../../hooks/useOwnedData'
import { dataEngine } from '../../utils/appData'

export default function DataRecovery() {
  const workspace = useOwnedData('settings')
  const [message, setMessage] = useState('')
  const status = dataEngine.status(workspace.ownerId)
  const importFrom = source => {
    if (!window.confirm(`Copy ${source === 'legacy' ? 'unassigned legacy' : 'guest'} tasks and notes into ${workspace.ownerId ? 'this account' : 'this guest workspace'}? Only continue if these records belong to you. Originals will be kept.`)) return
    try {
      workspace.assertCurrent()
      const result = dataEngine.importData(workspace.ownerId, source)
      setMessage(`Copied ${result.tasks} tasks and ${result.notes} notes. Originals were preserved.`)
      if (workspace.ownerId) {
        void dataEngine.sync('tasks', workspace.ownerId)
        void dataEngine.sync('notes', workspace.ownerId)
      }
    } catch (error) { setMessage(`Import could not finish. Originals are preserved; retrying will not duplicate copied records. ${error.message}`) }
  }
  return <div className="bg-surface border border-border rounded-2xl p-5 space-y-3">
    <h2 className="font-bold text-primary">Data recovery and import</h2>
    <p className="text-sm text-muted">Legacy data has no verified account owner. It is preserved separately and is never uploaded automatically. Copy only your own tasks and notes. Repeating an import does not duplicate records.</p>
    <div className="flex gap-3">
      <button type="button" onClick={() => importFrom('legacy')} className="px-3 py-2 border border-border rounded-xl">Import legacy tasks and notes</button>
      {workspace.ownerId && <button type="button" onClick={() => importFrom('guest')} className="px-3 py-2 border border-border rounded-xl">Copy guest tasks and notes</button>}
    </div>
    {status.reset && <p role="alert" className="text-red-500">A reset is incomplete. Editing and synchronization are paused for this workspace. Retry Factory Reset Data below.</p>}
    {status.errors.length > 0 && <p role="status" className="text-sm text-muted">Some changes are saved on this device but could not sync. Reconnect to retry. {status.errors[0]}</p>}
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
  </div>
}
