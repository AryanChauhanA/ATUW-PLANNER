import { useState } from 'react'
import { useOwnedData } from '../../hooks/useOwnedData'
import { dataEngine, guestImportPrompt } from '../../utils/appData'

export default function DataRecovery() {
  const workspace = useOwnedData('settings')
  const [message, setMessage] = useState('')
  const status = dataEngine.status(workspace.ownerId)
  const importGuest = () => {
    try {
      workspace.assertCurrent()
      if (!guestImportPrompt.openManual()) setMessage('There are no new guest tasks or notes to import into this account.')
    } catch (error) { setMessage(error.message) }
  }
  const recoverOlder = () => {
    if (!window.confirm(`Recover older tasks and notes with unknown ownership into ${workspace.ownerId ? 'this account' : 'this guest workspace'}? Only continue if these records belong to you. Originals will be kept.`)) return
    try {
      workspace.assertCurrent()
      const result = dataEngine.importData(workspace.ownerId, 'legacy')
      setMessage(`Copied ${result.tasks} tasks and ${result.notes} notes. Originals were preserved.`)
      if (workspace.ownerId) {
        void dataEngine.sync('tasks', workspace.ownerId)
        void dataEngine.sync('notes', workspace.ownerId)
      }
    } catch (error) { setMessage(`Import could not finish. Originals are preserved; retrying will not duplicate copied records. ${error.message}`) }
  }
  return <div className="bg-surface border border-border rounded-2xl p-5 space-y-3">
    <h2 className="font-bold text-primary">Data Recovery &amp; Import</h2>
    <p className="text-sm text-muted">Import guest data to copy this device’s guest tasks and notes into your account. Recover older data only when older records with unknown ownership belong to you. Originals are preserved, repeat imports skip copied records, and completion history and streaks stay unchanged.</p>
    <div className="flex gap-3">
      <button type="button" onClick={recoverOlder} className="px-3 py-2 border border-border rounded-xl">Recover older data</button>
      {workspace.ownerId && <button type="button" onClick={importGuest} className="px-3 py-2 border border-border rounded-xl">Import guest data</button>}
    </div>
    {status.reset && <p role="alert" className="text-red-500">A reset is incomplete. Editing and synchronization are paused for this workspace. Retry Factory Reset Data below.</p>}
    {status.errors.length > 0 && <p role="status" className="text-sm text-muted">Some changes are saved on this device but could not sync. Reconnect to retry. {status.errors[0]}</p>}
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
  </div>
}
