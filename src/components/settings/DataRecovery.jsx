import { useSettings } from '../../contexts/SettingsContext'
import { playCreate } from '../../utils/audio'
import { useState } from 'react'
import { useOwnedData } from '../../hooks/useOwnedData'
import { dataEngine, guestImportPrompt } from '../../utils/appData'
import ConfirmationDialog from '../common/ConfirmationDialog'
import { captureConfirmationScope, assertConfirmationScope } from '../../utils/confirmationScope'

export default function DataRecovery() {
  const workspace = useOwnedData('settings')
  const { audioChimes } = useSettings()
  const [message, setMessage] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const status = dataEngine.status(workspace.ownerId)
  const olderData = dataEngine.legacyRecoveryOffer(workspace.ownerId)
  const importGuest = () => {
    try {
      workspace.assertCurrent()
      if (!guestImportPrompt.openManual()) setMessage('There are no new guest tasks or notes to import into this account.')
    } catch (error) { setMessage(error.message) }
  }
  const recoverOlder = () => {
    try {
      setConfirmation({
        scope: captureConfirmationScope(dataEngine, workspace.ownerId), check: workspace.assertCurrent,
        description: `Recover older tasks and notes with unknown ownership into ${workspace.ownerId ? 'this account' : 'this guest workspace'}? Only continue if these records belong to you. Originals will be kept.`,
      })
      if (audioChimes) void playCreate()
    } catch (error) { setMessage(error.message) }
  }
  const confirmRecovery = () => {
    try {
      assertConfirmationScope(dataEngine, confirmation.scope)
      confirmation.check()
      const ownerId = confirmation.scope.ownerId
      const result = dataEngine.importData(ownerId, 'legacy')
      setMessage(`Copied ${result.tasks} tasks and ${result.notes} notes. Originals were preserved.`)
      setConfirmation(null)
      if (ownerId) {
        void dataEngine.sync('tasks', ownerId)
        void dataEngine.sync('notes', ownerId)
      }
    } catch (error) {
      const message = `Import could not finish. Originals are preserved; retrying will not duplicate copied records. ${error.message}`
      setMessage(message)
      throw new Error(message, { cause: error })
    }
  }
  return <div className="bg-surface border border-border planner-card rounded-2xl p-5 space-y-3">
    <h2 className="font-bold text-primary">Data Recovery &amp; Import</h2>
    <p className="text-sm text-muted">Import guest data to copy this device’s guest tasks and notes into your account. Originals are preserved, repeat imports skip copied records, and completion history and streaks stay unchanged.</p>
    <div className="flex items-start gap-3">
      {olderData && <div className="space-y-2">
        <button type="button" onClick={recoverOlder} className="px-3 py-2 border border-border rounded-xl">Recover older data</button>
        <p className="text-sm text-muted">Restore tasks and notes saved by a previous version of ATUW Planner.</p>
      </div>}
      {workspace.ownerId && <button type="button" onClick={importGuest} className="px-3 py-2 border border-border rounded-xl">Import guest data</button>}
    </div>
    {status.reset && <p role="alert" className="text-red-500">A reset is incomplete. Editing and synchronization are paused for this workspace. Retry Factory Reset Data below.</p>}
    {status.errors.length > 0 && <p role="status" className="text-sm text-muted">Some changes are saved on this device but could not sync. Reconnect to retry. {status.errors[0]}</p>}
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
    {confirmation && <ConfirmationDialog title="Recover older data" description={confirmation.description} counts={olderData || { tasks: 0, notes: 0 }} confirmLabel="Recover older data" onConfirm={confirmRecovery} onCancel={() => setConfirmation(null)} />}
  </div>
}
