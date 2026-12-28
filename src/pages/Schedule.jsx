import { useState, useEffect, useRef } from 'react'
import { readTasks, saveTasks, loadTasks, syncTasks } from '../utils/taskStore'
import { useLocation } from 'react-router-dom'
import { Sparkles, History, BarChart3, Shrink } from 'lucide-react'
import { useSettings } from '../contexts/SettingsContext'
import { supabase } from '../lib/supabase'

import Grid from '../components/schedule/Grid'
import TaskModal from '../components/schedule/TaskModal'
import HistoryModal from '../components/schedule/HistoryModal' 
import InsightsModal from '../components/schedule/InsightsModal'

export default function Schedule() {
  const location = useLocation()
  const { targetHour, targetDay } = location.state || {}

  const [isInsightsOpen, setIsInsightsOpen] = useState(false)
  const [isFullView, setIsFullView] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false) 
  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [selectedSlot, setSelectedSlot] = useState(null)
  const [editingTask, setEditingTask] = useState(null)
  
  const { startOfWeek, timeFormat, defaultBlock } = useSettings()

  const [tasks, setTasks] = useState([])
  const tasksRef = useRef([])
  const activeUser = useRef(undefined)
  useEffect(() => { let live = true, version = 0, current = undefined, sawAuth = false; const show = value => { tasksRef.current = value; setTasks(value) }; const refresh = async (id, v) => { await syncTasks(id); await loadTasks(id); if (live && version === v) show(readTasks(id)) }; const activate = session => { const id = session?.user?.id || null; if (id === current) return; current = id; activeUser.current = id; const v = ++version; show(readTasks(id)); setIsModalOpen(false); setEditingTask(null); if (id) void refresh(id, v) }; const onOnline = () => { if (current) void refresh(current, version) }; window.addEventListener('online', onOnline); const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => { sawAuth = true; setTimeout(() => { if (live) activate(session) }, 0) }); supabase.auth.getSession().then(({ data }) => { if (live && !sawAuth) activate(data.session) }).catch(() => { if (live && !sawAuth) activate(null) }); return () => { live = false; ++version; activeUser.current = undefined; subscription.unsubscribe(); window.removeEventListener('online', onOnline) } }, [])
    const commitTasks = update => { const id = activeUser.current; if (id === undefined) return; const before = tasksRef.current; const next = update(before); const changed = next.filter(task => JSON.stringify(task) !== JSON.stringify(before.find(old => old.id === task.id))).map(task => task.id); const removed = before.filter(task => !next.some(item => item.id === task.id)).map(task => task.id); saveTasks(id, next, changed, removed); tasksRef.current = next; setTasks(next); if (id) void syncTasks(id) }
    const handleSlotClick = (day, hour) => {
    setEditingTask(null)
    setSelectedSlot({ day, hour })
    setIsModalOpen(true)
  }

  const handleTaskClick = (task) => {
    setEditingTask(task)
    setSelectedSlot({ day: task.day, hour: task.hour })
    setIsModalOpen(true)
  }

  const handleSaveTask = taskData => { if (editingTask) { commitTasks(current => current.map(t => t.id === editingTask.id ? { ...t, ...taskData } : t)) } else { const newTask = { id: Math.random().toString(36).substr(2, 9), day: selectedSlot.day, hour: selectedSlot.hour, duration: parseInt(defaultBlock), ...taskData }; commitTasks(current => [...current, newTask]) } setIsModalOpen(false); setEditingTask(null) }
  const handleDeleteTask = taskId => { commitTasks(current => current.filter(t => t.id !== taskId)); setIsModalOpen(false); setEditingTask(null) }
  const handleLoadSnapshot = snapshotTasks => commitTasks(() => snapshotTasks)

  return (
    <div className="max-w-7xl mx-auto flex flex-col h-full pb-8">
      
      <div className="mb-4 flex flex-row justify-between items-center gap-2">
        <div>
          <h1 className="text-xl md:text-3xl font-extrabold text-primary tracking-tight">Weekly Plan</h1>
          <p className="hidden md:block text-muted text-sm font-medium mt-1 uppercase tracking-widest">
            24x7 Schedule Canvas
          </p>
        </div>
        
        <div className="flex gap-2">
          <button onClick={() => setAiModalOpen(true)} className="flex items-center justify-center p-2.5 md:px-4 md:py-2 bg-brand/10 text-brand md:text-sm font-bold rounded-xl border border-brand/20 hover:bg-brand/20 transition-all shadow-sm">
            <Sparkles size={18} />
            <span className="hidden md:inline ml-2">AI Copilot</span>
          </button>
          
          <button 
            onClick={() => setIsHistoryOpen(true)}
            className="flex items-center justify-center p-2.5 md:px-4 md:py-2 bg-surface hover:bg-surface-hover text-muted hover:text-primary md:text-sm font-bold rounded-xl border border-border transition-all"
          >
            <History size={18} />
            <span className="hidden md:inline ml-2">History</span>
          </button>
          
          <button 
            onClick={() => setIsInsightsOpen(true)}
            className="flex items-center justify-center p-2.5 md:px-4 md:py-2 bg-surface hover:bg-surface-hover text-muted hover:text-primary md:text-sm font-bold rounded-xl border border-border transition-all"
          >
            <BarChart3 size={18} />
            <span className="hidden md:inline ml-2">Insights</span>
          </button>

          <button 
            onClick={() => setIsFullView(!isFullView)}
            className={`md:hidden flex items-center justify-center p-2.5 hover:bg-surface-hover font-bold rounded-xl border transition-all ${isFullView ? 'bg-brand/10 text-brand border-brand/30' : 'bg-surface text-muted hover:text-primary border-border'}`}
          >
            <Shrink size={18} />
          </button>
        </div>
      </div>

      <Grid 
        tasks={tasks} 
        onSlotClick={handleSlotClick} 
        onTaskClick={handleTaskClick}
        isFullView={isFullView}
        targetHour={targetHour}
        targetDay={targetDay}
        startOfWeek={startOfWeek} 
        timeFormat={timeFormat} 
      />

      <TaskModal 
        isOpen={isModalOpen} 
        onClose={() => {
          setIsModalOpen(false)
          setEditingTask(null)
        }} 
        onSave={handleSaveTask}
        onDelete={handleDeleteTask}
        selectedSlot={selectedSlot}
        editingTask={editingTask}
        tasks={tasks}
        defaultDuration={parseInt(defaultBlock)} 
      />

      <HistoryModal 
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        currentTasks={tasks}
        onLoadSnapshot={handleLoadSnapshot}
      />

      <InsightsModal 
        isOpen={isInsightsOpen}
        onClose={() => setIsInsightsOpen(false)}
        tasks={tasks}
      />

      {aiModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm">
          <div className="bg-surface border border-brand/30 rounded-2xl p-8 max-w-md w-full shadow-2xl relative">
            <button onClick={() => setAiModalOpen(false)} className="absolute top-4 right-4 text-muted hover:text-primary">✕</button>
            <div className="flex flex-col items-center text-center gap-4">
              <Sparkles size={48} className="text-brand opacity-50" />
              <h2 className="text-2xl font-bold text-primary">ATUW AI Core</h2>
              <p className="text-muted text-sm">
                Neural connection is currently offline. AI assistance, auto-scheduling, and smart insights are scheduled for the next major update.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}