export const defaults = {
  displayName: '', strictMode: false, audioChimes: true, startOfWeek: 'Monday',
  timeFormat: '12h', defaultBlock: '60', accentColor: 'cyan', aiStyle: 'Balanced',
}

export const definitions = {
  tasks: {
    legacy: 'atuw_tasks', table: 'tasks',
    decode: row => ({ ...row.metadata, id: row.id, day: row.day, hour: row.hour,
      title: row.metadata?.title || row.text || '', duration: row.duration || row.metadata?.duration || 60,
      isRoutine: row.is_routine ?? row.metadata?.isRoutine ?? true,
      targetDate: row.target_date ?? row.metadata?.targetDate ?? null, completed: row.completed ?? row.metadata?.completed ?? false }),
    encode: (task, userId) => ({ id: task.id, user_id: userId, day: task.day, hour: task.hour,
      duration: task.duration || 60, is_routine: task.isRoutine !== false,
      target_date: task.targetDate || null, completed: task.completed || false,
      text: task.title || task.text || 'task', metadata: task }),
  },
  notes: {
    legacy: 'atuw_neural_notes', table: 'neural_notes',
    decode: row => ({ ...row.metadata, id: row.id, content: row.content }),
    encode: (note, userId) => ({ id: note.id, user_id: userId, content: note.content || '',
      metadata: { title: note.title, parentId: note.parentId, updatedAt: note.updatedAt } }),
  },
  snapshots: {
    legacy: 'atuw_schedule_history', table: 'schedule_history',
    decode: row => ({ ...row.snapshot_data, id: row.id, createdAt: row.snapshot_data?.createdAt || row.created_at }),
    encode: (snapshot, userId) => ({ id: snapshot.id, user_id: userId, snapshot_data: snapshot }),
  },
  settings: { table: 'user_settings', column: 'settings' },
  completions: { table: 'user_settings', column: 'daily_history' },
}

export const historyItems = history => Object.entries(history || {}).flatMap(([date, ids]) =>
  (Array.isArray(ids) ? ids : []).map(taskId => ({ id: JSON.stringify([date, taskId]), date, taskId, done: true })))

export const toHistory = items => {
  const history = {}
  items.filter(item => item.done).forEach(({ date, taskId }) => {
    (history[date] ||= []).push(taskId)
  })
  return history
}

export const settingsItems = settings => Object.entries(settings || {}).map(([id, value]) => ({ id, value }))
export const toSettings = items => ({ ...defaults, ...Object.fromEntries(items.map(item => [item.id, item.value])) })
