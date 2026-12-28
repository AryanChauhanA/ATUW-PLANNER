import { supabase } from '../lib/supabase'

const BASE = 'atuw_neural_notes'
const cacheKey = userId => userId ? `${BASE}:${userId}` : `${BASE}:guest`
const pendingKey = userId => `${BASE}:pending:${userId}`
const deletedKey = userId => `${BASE}:deleted:${userId}`
const readArray = key => {
    try {
        const value = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(value) ? value : []
    } catch { return [] }
}
export const readNotes = userId => readArray(cacheKey(userId))

export const saveNotes = (userId, notes, changed = [], removed = []) => {
    localStorage.setItem(cacheKey(userId), JSON.stringify(notes));
    if (!userId) return;
    const pending = new Set(readArray(pendingKey(userId)));
    const deleted = new Set(readArray(deletedKey(userId)));
    changed.forEach(id => {
        pending.add(id);
        deleted.delete(id)
    });
    removed.forEach(id => {
        pending.delete(id);
        deleted.add(id)
    });
    localStorage.setItem(pendingKey(userId), JSON.stringify([...pending]));
    localStorage.setItem(deletedKey(userId), JSON.stringify([...deleted]))
}

export async function loadNotes(userId) {
    if (!userId) return readNotes(userId);
    const pendingBefore = readArray(pendingKey(userId));
    const deletedBefore = readArray(deletedKey(userId));
    const { data, error } = await supabase.from('neural_notes').select('*').eq('user_id', userId);
    const local = readNotes(userId);
    if (error) {
        console.error('Notes load error:', error);
        return local
    } const pending = new Set([...pendingBefore, ...readArray(pendingKey(userId))]);
    const deleted = new Set([...deletedBefore, ...readArray(deletedKey(userId))]);
    const merged = new Map((data || []).map(row => [row.id, { ...row.metadata, id: row.id, content: row.content }]));

    local.filter(note => pending.has(note.id)).forEach(note => merged.set(note.id, note));
    const result = [...merged.values()].filter(note => !deleted.has(note.id));
    localStorage.setItem(cacheKey(userId), JSON.stringify(result));
    return result
}

const syncUpserts = async userId => {
    const saved = readNotes(userId);
    const ids = new Set(readArray(pendingKey(userId)));
    const changed = saved.filter(note => ids.has(note.id));
    if (!changed.length) return;
    const rows = changed.map(note => ({ id: note.id, user_id: userId, content: note.content || '', metadata: { title: note.title, parentId: note.parentId, updatedAt: note.updatedAt } }));
    const { error } = await supabase.from('neural_notes').upsert(rows, { onConflict: 'id' });
    if (error) {
        console.error('Notes sync error:', error);
        return
    } const sent = new Map(changed.map(note => [note.id, JSON.stringify(note)]));
    const current = readNotes(userId);
    const remaining = readArray(pendingKey(userId)).filter(id => !sent.has(id) || JSON.stringify(current.find(note => note.id === id)) !== sent.get(id));
    localStorage.setItem(pendingKey(userId), JSON.stringify(remaining))
}
const syncDeletes = async userId => {
    const ids = readArray(deletedKey(userId));
    if (!ids.length) return;
    const { error } = await supabase.from('neural_notes').delete().eq('user_id', userId).in('id', ids);
    if (error) {
        console.error('Notes delete error:', error);
        return
    } const remaining = readArray(deletedKey(userId)).filter(id => !ids.includes(id));
    localStorage.setItem(deletedKey(userId), JSON.stringify(remaining))
}
let syncQueue = Promise.resolve()
export const syncNotes = userId => {
    if (!userId) return Promise.resolve();
    syncQueue = syncQueue.catch(() => { }).then(async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id !== userId) return;
        await syncUpserts(userId);
        const { data: { session: latest } } = await supabase.auth.getSession();
        if (latest?.user?.id === userId) await syncDeletes(userId)
    });
    return syncQueue.catch(error => console.error('Notes sync error:', error))
}