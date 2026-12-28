import { dataEngine } from './appData'

export const readTasks = id => dataEngine.read('tasks', id)
export const saveTasks = (id, items, changed, removed) => dataEngine.save('tasks', id, items, changed, removed)
export const loadTasks = async id => { await dataEngine.load('tasks', id); return readTasks(id) }
export const syncTasks = id => dataEngine.sync('tasks', id)
export const clearTasks = id => dataEngine.reset(id, true)
