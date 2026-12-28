import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

export default function ConfirmationDialog({ title, description, confirmLabel, destructive = false, counts, onConfirm, onCancel }) {
  const titleId = useId(), descriptionId = useId()
  const dialog = useRef(null), cancel = useRef(null), inFlight = useRef(false), mounted = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    mounted.current = true
    const node = dialog.current
    const previous = document.activeElement
    if (!node.open) node.showModal()
    cancel.current?.focus()
    return () => {
      mounted.current = false
      if (node.open) node.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  const cancelAction = () => { if (!inFlight.current) onCancel() }
  const confirmAction = async event => {
    event.preventDefault()
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    dialog.current?.focus() // Keep focus in the modal before disabling its buttons.
    setError('')
    try { await onConfirm() } catch (cause) {
      if (mounted.current) setError(cause.message || 'The action could not be completed. Try again.')
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return <dialog ref={dialog} tabIndex={-1} aria-labelledby={titleId} aria-describedby={descriptionId} aria-busy={busy} onCancel={event => { event.preventDefault(); cancelAction() }} className={`m-auto w-[calc(100%_-_2rem)] max-w-md max-h-[calc(100dvh_-_2rem)] overflow-y-auto rounded-2xl border bg-surface p-5 md:p-6 text-primary shadow-2xl backdrop:bg-background/70 backdrop:backdrop-blur-sm ${destructive ? 'border-red-500/50' : 'border-border'}`}>
    <form onSubmit={confirmAction}>
      <h2 id={titleId} className={`text-xl font-bold mb-3 flex items-center gap-2 ${destructive ? 'text-red-500' : ''}`}>
        {destructive && <AlertTriangle size={22} aria-hidden="true" className="shrink-0" />}{title}
      </h2>
      <p id={descriptionId} className="text-sm text-muted whitespace-pre-line break-words">{description}</p>
      {counts && <dl className="my-4 flex gap-6 text-sm">
        <div><dt className="text-muted">Tasks eligible</dt><dd className="font-bold">{counts.tasks}</dd></div>
        <div><dt className="text-muted">Notes eligible</dt><dd className="font-bold">{counts.notes}</dd></div>
      </dl>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}
      <div className="mt-6 flex flex-col-reverse sm:flex-row gap-3">
        <button ref={cancel} type="button" disabled={busy} onClick={cancelAction} className="flex-1 min-h-11 rounded-xl border border-border px-4 py-3 disabled:opacity-60">Cancel</button>
        <button type="submit" disabled={busy} className={`flex-1 min-h-11 rounded-xl px-4 py-3 font-bold text-white disabled:opacity-60 ${destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-brand hover:bg-brand-hover'}`}>{busy ? 'Working…' : confirmLabel}</button>
      </div>
    </form>
  </dialog>
}
