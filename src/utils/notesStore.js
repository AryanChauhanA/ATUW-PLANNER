import { dataEngine } from './appData'

export const readNotes = id => dataEngine.read('notes', id)
export const saveNotes = (id, items, changed, removed) => dataEngine.save('notes', id, items, changed, removed)
export const loadNotes = async id => { await dataEngine.load('notes', id); return readNotes(id) }
export const syncNotes = id => dataEngine.sync('notes', id)
