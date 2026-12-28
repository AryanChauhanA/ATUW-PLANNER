import { useState } from 'react'
import { BrainCircuit } from 'lucide-react'
import { useOwnedData } from '../hooks/useOwnedData'

import NexusList from '../components/notes/NexusList'
import HubEditor from '../components/notes/HubEditor'
import BranchEditor from '../components/notes/BranchEditor'

export default function Notes() {
  const { items: notes, update: commitNotes, ready } = useOwnedData('notes')
  const [nameDialog, setNameDialog] = useState(null)

  const [activeHubId, setActiveHubId] = useState(null)
  const [activeBranchId, setActiveBranchId] = useState(null)
  const [maximizedNode, setMaximizedNode] = useState(null)

  if (!ready) return <div className="p-4 text-muted">Loading notes...</div>
  const rootHubs = notes.filter(n => !n.parentId).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
  const activeHub = notes.find(n => n.id === activeHubId)
  const activeBranch = notes.find(n => n.id === activeBranchId)
  const focusMode = maximizedNode === 'hub' && activeHub ? 'hub' : maximizedNode === 'branch' && activeBranch ? 'branch' : null
  const hubBranches = activeHub ? notes.filter(n => n.parentId === activeHub.id) : []

  const createNote = (parentId = null) => setNameDialog({ parentId, name: '' })
  const finishCreate = (parentId, name) => {
        const newNote = {
      id: Date.now().toString(),
      title: name.trim() || (parentId ? 'New Branch' : 'New Neural Hub'),
      content: '',
      parentId,
      updatedAt: Date.now()
    }
    if (!commitNotes(current => [newNote, ...current])) return false
    if (parentId) {
      setActiveBranchId(newNote.id)
      if (maximizedNode === 'hub') setMaximizedNode(null)
    } else {
      setActiveHubId(newNote.id)
      setActiveBranchId(null)
    }
  }

  const updateNote = (id, field, value) => {
    commitNotes(current => current.map(note => note.id === id ? { ...note, [field]: value, updatedAt: Date.now() } : note))
  }

  const deleteNote = id => {
    if (!commitNotes(current => current.filter(note => note.id !== id && note.parentId !== id))) return
    if (activeHubId === id) {
      setActiveHubId(null);
      setActiveBranchId(null)
    } if (activeBranchId === id) setActiveBranchId(null)
  }

  return (
    <div className="flex flex-col h-full pb-20 md:pb-4 max-w-[1600px] mx-auto overflow-hidden">
      <div className="mb-4 flex-shrink-0">
        <h1 className="text-xl md:text-3xl font-extrabold text-primary tracking-tight flex items-center gap-2">
          <BrainCircuit className="text-brand" size={28} /> Neural Notes
        </h1>
      </div>

      <div className="flex flex-1 gap-4 overflow-hidden h-[calc(100vh-12rem)] md:h-[calc(100vh-8rem)]">

        <NexusList
          hubs={rootHubs}
          activeHubId={activeHubId}
          setActiveHubId={setActiveHubId}
          setActiveBranchId={setActiveBranchId}
          createNote={createNote}
          isHidden={focusMode !== null}
        />

        {activeHub && (
          <HubEditor
            hub={activeHub}
            branches={hubBranches}
            activeBranchId={activeBranchId}
            activeHubId={activeHubId}
            setActiveHubId={setActiveHubId}
            setActiveBranchId={setActiveBranchId}
            updateNote={updateNote}
            createNote={createNote}
            deleteNote={deleteNote}
            isHidden={focusMode === 'branch'}
            isMaximized={focusMode === 'hub'}
            toggleMaximize={() => setMaximizedNode(maximizedNode === 'hub' ? null : 'hub')}
          />
        )}

        {activeBranch && (
          <BranchEditor
            branch={activeBranch}
            parentHub={activeHub}
            branches={hubBranches}
            setActiveBranchId={setActiveBranchId}
            updateNote={updateNote}
            deleteNote={deleteNote}
            isHidden={focusMode === 'hub'}
            isMaximized={focusMode === 'branch'}
            toggleMaximize={() => setMaximizedNode(maximizedNode === 'branch' ? null : 'branch')}
          />
        )}
      </div>
{nameDialog && (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-sm transition-opacity p-4">
    <form className="bg-surface border border-border p-6 rounded-2xl shadow-2xl w-full max-w-sm border-t-brand/50" role="dialog" aria-modal="true" aria-labelledby="name-dialog-title" onSubmit={(e) => { e.preventDefault(); if (finishCreate(nameDialog.parentId, nameDialog.name) !== false) setNameDialog(null) }} onKeyDown={(e) => { if (e.key === 'Escape') setNameDialog(null) }}>
    <h2 id="name-dialog-title" className="text-xl font-bold text-primary mb-4">{nameDialog.parentId ? 'Create Branch' : 'Create Hub'}</h2>
    <label htmlFor="note-name" className="block text-sm font-medium text-muted mb-2">{nameDialog.parentId ? 'Branch name' : 'Hub name'}</label>
    <input id="note-name" type="text" autoFocus value={nameDialog.name} onChange={(e) => setNameDialog({ ...nameDialog, name: e.target.value })} placeholder={nameDialog.parentId ? 'New Branch' : 'New Neural Hub'} className="w-full bg-background border border-border rounded-xl px-4 py-3 mb-4 text-primary focus:outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/50 transition-all" />
    <div className="flex gap-3">
    <button type="button" onClick={() => setNameDialog(null)} className="flex-1 px-4 py-3 rounded-xl border border-border text-muted hover:text-primary transition-colors">Cancel</button>
    <button type="submit" className="flex-1 px-4 py-3 rounded-xl bg-brand text-white font-bold hover:bg-brand/90 transition-colors">Create</button>
    </div>
    </form>
    </div>
)}
    </div>
  )
}
