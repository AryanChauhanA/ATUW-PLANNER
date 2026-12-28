import { useState, useSyncExternalStore } from 'react'
import { dataEngine, workspaceAccess } from '../../utils/appData'
import ConfirmationDialog from '../common/ConfirmationDialog'
import { captureConfirmationScope, assertConfirmationScope } from '../../utils/confirmationScope'

export default function DataStatus() {
  useSyncExternalStore(dataEngine.subscribe, dataEngine.getVersion)
  const owner = dataEngine.getOwner()
  if (owner === undefined) return null
  const status = dataEngine.status(owner)
  const access = workspaceAccess.status(owner)
  if (!status.reset && !status.errors.length && !status.readOnly) return null
  return <WorkspaceStatus key={owner === null ? 'guest' : `user:${owner}`} owner={owner} status={status} access={access} />
}

function WorkspaceStatus({ owner, status, access }) {
  // Unmounting the banner when editing resumes also clears stale recovery errors.
  const [requestError, setRequestError] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const openConfirmation = () => {
    setRequestError('')
    try {
      setConfirmation(captureConfirmationScope(dataEngine, owner))
    } catch (error) { setRequestError(error.message) }
  }
  const requestEditing = async () => {
    try {
      assertConfirmationScope(dataEngine, confirmation)
      const result = await workspaceAccess.requestHandoff(confirmation.ownerId, confirmation.auth, confirmation.epoch)
      if (!result.ok) throw new Error(result.error)
      setConfirmation(null)
    } catch (error) {
      const message = error?.message || 'A safe handoff could not be completed. Return to the writable tab and retry. No lock was bypassed.'
      setRequestError(message)
      throw new Error(message, { cause: error })
    }
  }
  const messages = {
    'insecure': 'Editing requires a secure connection. Open this app over HTTPS, or use localhost for local development. Insecure HTTP cannot safely coordinate editing.',
    'unsupported': 'This browser does not support Web Locks. Use a browser with Web Locks support to edit safely.',
    'loading': 'Loading current workspace data before allowing edits.',
    'yielding': 'Pausing edits and preserving pending work before handing editing to another tab.',
    'error': 'Editing remains paused because a safe transfer could not finish.',
    'other-tab': 'Another tab owns editing. You can request editing here without closing either tab.',
  }
  return <div role="status" aria-label="Workspace editing status" className="fixed top-2 md:top-auto md:bottom-2 left-2 right-2 z-[110] max-h-[50vh] overflow-y-auto rounded-xl border border-border bg-surface p-3 text-sm text-primary shadow-xl">
    <p>{status.readOnly ? `This workspace is read-only in this tab. ${access.requesting && access.reason === 'other-tab' ? 'Waiting for a safe handoff. Editing stays paused until current data has loaded.' : messages[access.reason]}` : status.reset ? 'Reset incomplete. This workspace is paused; retry reset in Settings.' : 'Cloud sync is unavailable. Your changes remain saved on this device and will retry.'}</p>
    {(requestError || access.error) && <p role="alert" className="mt-2">{requestError || access.error}</p>}
    {status.readOnly && access.reason === 'other-tab' && <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <button type="button" onClick={openConfirmation} disabled={!access.canRequest} className="min-h-11 rounded-xl bg-brand px-4 py-2 font-bold text-white disabled:opacity-60">{access.requesting ? 'Requesting editing…' : 'Make this tab editable'}</button>
      {!access.canRequest && !access.requesting && <span className="text-sm">{access.communication ? 'Wait for the current handoff to finish, then try again.' : 'This browser cannot request a handoff. Return to the writable tab, or close it manually after checking its saved work; editing will transfer automatically.'}</span>}
    </div>}
    <a className="mt-2 inline-block underline" href="/settings">Open Settings</a>
    {confirmation && <ConfirmationDialog title="Make this tab editable" description="Make this tab editable? The current writer will stop accepting edits and finish or preserve pending work, then become read-only. Both tabs can stay open. Unsaved form drafts stay in their original tab." confirmLabel="Make this tab editable" onConfirm={requestEditing} onCancel={() => setConfirmation(null)} />}
  </div>
}
