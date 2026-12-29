import { useSettings } from '../../contexts/SettingsContext'
import { playCreate } from '../../utils/audio'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { guestImportPrompt } from '../../utils/appData'

export default function GuestImportDialog() {
  const prompt = useSyncExternalStore(guestImportPrompt.subscribe, guestImportPrompt.getSnapshot, guestImportPrompt.getSnapshot)
  const { audioChimes } = useSettings()
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    if (prompt && node && !node.open) {
      node.showModal()
      if (audioChimes) void playCreate()
    }
    else if (!prompt && node?.open) node.close()
  }, [prompt, audioChimes])
  if (!prompt) return null
  const { offer, busy, error } = prompt
  return <dialog ref={dialog} aria-labelledby="guest-import-title" aria-describedby="guest-import-description" onCancel={event => {
    event.preventDefault()
    if (!busy) guestImportPrompt.dismiss(offer)
  }} className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border border-border bg-surface p-6 text-primary shadow-2xl backdrop:bg-background/70">
    <h2 id="guest-import-title" className="text-xl font-bold mb-3">Import guest data</h2>
    <p id="guest-import-description" className="text-sm text-muted">Copy your guest tasks and notes into this account. Your originals stay on this device. Completion history and streaks will stay unchanged.</p>
    <p className="mt-4 text-sm break-all">Destination account: <strong>{offer.destination}</strong></p>
    <dl className="my-4 flex gap-6 text-sm">
      <div><dt className="text-muted">Tasks eligible</dt><dd className="font-bold">{offer.tasks}</dd></div>
      <div><dt className="text-muted">Notes eligible</dt><dd className="font-bold">{offer.notes}</dd></div>
    </dl>
    {error && <p role="alert" className="mb-4 text-sm text-red-500">{error}</p>}
    <div className="flex gap-3">
      <button type="button" disabled={busy} onClick={() => guestImportPrompt.dismiss(offer)} className="flex-1 rounded-xl border border-border px-4 py-3">Not now</button>
      <button type="button" disabled={busy} onClick={() => guestImportPrompt.importGuest(offer)} className="flex-1 rounded-xl bg-brand px-4 py-3 font-bold text-white">Import guest data</button>
    </div>
  </dialog>
}
