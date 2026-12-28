import { useState } from 'react'
import { useOwnedData } from '../hooks/useOwnedData'
import { useLocation } from 'react-router-dom'
import { Sparkles, History, BarChart3, Shrink } from 'lucide-react'
import { useSettings } from '../contexts/SettingsContext'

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

  const { items: tasks, update: commitTasks } = useOwnedData('tasks')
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

  const handleSaveTask = taskData => {
    const saved = editingTask
      ? commitTasks(current => current.map(task => task.id === editingTask.id ? { ...task, ...taskData } : task))
      : commitTasks(current => [...current, {
        id: crypto.randomUUID(), day: selectedSlot.day, hour: selectedSlot.hour,
        duration: parseInt(defaultBlock), ...taskData,
      }])
    if (saved) { setIsModalOpen(false); setEditingTask(null) }
  }
  const handleDeleteTask = taskId => {
    if (commitTasks(current => current.filter(task => task.id !== taskId))) {
      setIsModalOpen(false)
      setEditingTask(null)
    }
  }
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