import { clearTasks } from '../../utils/taskStore'
import { AlertTriangle, Trash2, CalendarX2 } from 'lucide-react'
import { dataEngine } from '../../utils/appData'
import { useOwnedData } from '../../hooks/useOwnedData'

export default function DangerZone() {
  const workspace = useOwnedData('settings')
  
  const handleClearSchedule = async () => {
    const confirmed = window.confirm("Are you sure you want to clear your entire schedule? This will delete all current tasks. Your settings and neural notes will be safe.")
    if (!confirmed) return

    try {
      if (dataEngine.getOwner() !== workspace.ownerId) throw new Error('Account changed. Try again.')
      await clearTasks(workspace.ownerId)

      // 3. Force a reload to instantly clear the UI
      window.location.reload()
    } catch (error) {
      console.error("Error clearing schedule:", error)
      window.alert(error.message || 'Could not clear the schedule. Retry when connected.')
    }
  }

  const handleWipeData = async () => {
    const confirmed = window.confirm(`Permanently delete tasks, notes, history and settings for ${workspace.ownerId ? 'the currently signed-in account, locally and in the cloud' : 'this guest workspace'}? Other accounts, guest data when signed in, and unassigned legacy recovery copies are preserved. If cloud deletion fails, synchronization stays paused until you retry reset. Proceed?`)
    if (!confirmed) return

    try {
      // Reset also resumes a previously incomplete reset; ordinary edits stay blocked.
      if (dataEngine.getOwner() !== workspace.ownerId) throw new Error('Account changed. Try again.')
      await dataEngine.reset(workspace.ownerId)
      window.location.href = '/'
    } catch (error) {
      console.error("Error wiping data:", error)
      window.alert(error.message || 'Reset incomplete. Synchronization is paused; retry reset.')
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
          onClick={handleClearSchedule}
          className="flex items-center justify-center gap-2 w-full px-4 py-3 bg-surface border border-red-500/30 text-red-400 rounded-xl text-sm font-bold hover:bg-red-500/10 transition-colors"
        >
          <CalendarX2 size={18} />
          Clear Schedule
        </button>

        {/* Wipe All Data Button */}
        <button 
          onClick={handleWipeData}
          className="flex items-center justify-center gap-2 w-full px-4 py-3 bg-red-500/10 border border-red-500/50 text-red-500 rounded-xl text-sm font-bold hover:bg-red-500 hover:text-white transition-colors"
        >
          <Trash2 size={18} />
          Factory Reset Data
        </button>
      </div>
    </div>
  )
}
