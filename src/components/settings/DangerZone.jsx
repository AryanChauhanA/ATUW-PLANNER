import { useSettings } from '../../contexts/SettingsContext'
import { playWarning } from '../../utils/audio'
import { useState } from 'react'
import ConfirmationDialog from '../common/ConfirmationDialog'
import { captureConfirmationScope, assertConfirmationScope } from '../../utils/confirmationScope'
import { clearTasks } from '../../utils/taskStore'
import { AlertTriangle, Trash2, CalendarX2 } from 'lucide-react'
import { dataEngine } from '../../utils/appData'
import { useOwnedData } from '../../hooks/useOwnedData'

export default function DangerZone() {
  const workspace = useOwnedData('settings')
  const { audioChimes } = useSettings()
  
  const [confirmation, setConfirmation] = useState(null)
  const [message, setMessage] = useState('')
  const requestAction = action => {
    try {
      const scope = captureConfirmationScope(dataEngine, workspace.ownerId)
      const description = action === 'clear'
        ? 'Are you sure you want to clear your entire schedule? This will delete all current tasks. Your settings and neural notes will be safe.'
        : `Permanently delete tasks, notes, history and settings for ${scope.ownerId ? 'the currently signed-in account, locally and in the cloud' : 'this guest workspace'}? Other accounts, guest data when signed in, and unassigned legacy recovery copies are preserved. If cloud deletion fails, synchronization stays paused until you retry reset. Proceed?`
      setMessage('')
      setConfirmation({ action, scope, description })
      if (audioChimes) void playWarning()
    } catch (error) { setMessage(error.message) }
  }
  const confirmAction = async () => {
    try {
      assertConfirmationScope(dataEngine, confirmation.scope)
      // Core reset guards still check current write ownership and permit retrying
      // an incomplete reset. No ordinary-edit guard can block that recovery path.
      if (confirmation.action === 'clear') {
        await clearTasks(confirmation.scope.ownerId)
        window.location.reload()
      } else {
        await dataEngine.reset(confirmation.scope.ownerId)
        window.location.href = '/'
      }
    } catch (error) {
      console.error(confirmation.action === 'clear' ? 'Error clearing schedule:' : 'Error wiping data:', error)
      throw error
    }
  }

  return (
    <div className="bg-red-500/5 border border-red-500/20 rounded-2xl p-5 md:p-6 shadow-sm mt-8">
      <div className="flex items-center gap-2 mb-5">
        <AlertTriangle size={18} className="text-red-500" />
        <h2 className="text-sm font-bold text-red-500 uppercase tracking-widest">Danger Zone</h2>
      </div>
      
      <p className="text-sm text-muted mb-6">
        Destructive actions. Please be certain before proceeding as these cannot be undone.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Clear Schedule Button */}
        <button 
          onClick={() => requestAction('clear')}
          className="flex items-center justify-center gap-2 w-full px-4 py-3 bg-surface border border-red-500/30 text-red-400 rounded-xl text-sm font-bold hover:bg-red-500/10 transition-colors"
        >
          <CalendarX2 size={18} />
          Clear Schedule
        </button>

        {/* Wipe All Data Button */}
        <button 
          onClick={() => requestAction('reset')}
          className="flex items-center justify-center gap-2 w-full px-4 py-3 bg-red-500/10 border border-red-500/50 text-red-500 rounded-xl text-sm font-bold hover:bg-red-500 hover:text-white transition-colors"
        >
          <Trash2 size={18} />
          Factory Reset Data
        </button>
      </div>
      {message && <p role="alert" className="mt-3 text-sm text-red-500">{message}</p>}
      {confirmation && <ConfirmationDialog title={confirmation.action === 'clear' ? 'Clear Schedule' : 'Factory Reset Data'} description={confirmation.description} confirmLabel={confirmation.action === 'clear' ? 'Clear Schedule' : 'Factory Reset Data'} destructive onConfirm={confirmAction} onCancel={() => setConfirmation(null)} />}
    </div>
  )
}
