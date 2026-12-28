import { supabase } from '../lib/supabase'

const BASE = 'atuw_tasks'
const cacheKey = userId => userId ? `${BASE}:${userId}` : `${BASE}:guest`
const pendingKey = userId => `${BASE}:pending:${userId}`
const deletedKey = userId => `${BASE}:deleted:${userId}`
const readArray = key => {
    try {
        const value = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(value) ? value : []
    } catch { return [] }
}
export const readTasks = userId => readArray(cacheKey(userId))

export const saveTasks = (userId, tasks, changed = [], removed = []) => {
    localStorage.setItem(cacheKey(userId), JSON.stringify(tasks));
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

const pullTasks = async userId => {
    if (!userId) return readTasks(userId);
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user.id !== userId) return readTasks(userId);

    const { data, error } = await supabase.from('tasks').select('*').eq('user_id', userId);
    const { data: { session: latest } } = await supabase.auth.getSession();
    if (latest?.user.id !== userId) return readTasks(userId);
    const local = readTasks(userId);
    if (error) {
        console.error('Tasks load error:', error);
        return local
    } const pending = new Set(readArray(pendingKey(userId)));
    const deleted = new Set(readArray(deletedKey(userId)));
    const merged = new Map((data || []).map(row => [row.id, { ...row.metadata, id: row.id, day: row.day, hour: row.hour, duration: row.duration || 1, isRoutine: row.is_routine, targetDate: row.target_date, completed: row.completed }]));

    local.filter(task => pending.has(task.id)).forEach(task => merged.set(task.id, task));
    const result = [...merged.values()].filter(task => !deleted.has(task.id));
    localStorage.setItem(cacheKey(userId), JSON.stringify(result));
    return result
}

const syncUpserts = async userId => {
    const saved = readTasks(userId);
    const ids = new Set(readArray(pendingKey(userId)));
    const changed = saved.filter(task => ids.has(task.id));
    if (!changed.length) return;
    const rows = changed.map(task => ({ id: task.id, user_id: userId, day: task.day, hour: task.hour, duration: task.duration || 1, is_routine: task.isRoutine !== undefined ? task.isRoutine : (task.is_routine ?? true), target_date: task.targetDate || task.target_date || null, completed: task.completed || false, text: task.title || task.text || 'task', metadata: task }));
    const { error } = await supabase.from('tasks').upsert(rows, { onConflict: 'id' });
    if (error) {
        console.error('Tasks sync error:', error);
        return
    } const sent = new Map(changed.map(task => [task.id, JSON.stringify(task)]));
    const current = readTasks(userId);
    const remaining = readArray(pendingKey(userId)).filter(id => !sent.has(id) || JSON.stringify(current.find(task => task.id === id)) !== sent.get(id));
    localStorage.setItem(pendingKey(userId), JSON.stringify(remaining))
}
const syncDeletes = async userId => {
    const ids = readArray(deletedKey(userId));
    if (!ids.length) return;
    const { error } = await supabase.from('tasks').delete().eq('user_id', userId).in('id', ids);
    if (error) {
        console.error('Tasks delete error:', error);
        return
    } const remaining = readArray(deletedKey(userId)).filter(id => !ids.includes(id));
    localStorage.setItem(deletedKey(userId), JSON.stringify(remaining))
}
const queues = new Map();
const enqueue = (userId, work) => { const next = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(work); queues.set(userId, next); next.finally(() => { if (queues.get(userId) === next) queues.delete(userId); }).catch(() => {}); return next; };
export const loadTasks = userId => !userId ? Promise.resolve(readTasks(userId)) : enqueue(userId, () => pullTasks(userId)).catch(error => { console.error('Tasks load error:', error); return readTasks(userId); });
export const syncTasks = userId => !userId ? Promise.resolve() : enqueue(userId, async () => { const { data: { session } } = await supabase.auth.getSession(); if (session?.user.id !== userId) return; await syncUpserts(userId); const { data: { session: latest } } = await supabase.auth.getSession(); if (latest?.user.id === userId) await syncDeletes(userId); }).catch(error => console.error('Tasks sync error:', error));
export const clearTasks = userId => userId ? enqueue(userId, async () => { const { data: { session } } = await supabase.auth.getSession(); if (session?.user.id !== userId) throw new Error('Account changed'); const { error } = await supabase.from('tasks').delete().eq('user_id', userId); if (error) throw error; localStorage.removeItem(cacheKey(userId)); localStorage.removeItem(pendingKey(userId)); localStorage.removeItem(deletedKey(userId)); localStorage.removeItem(BASE); }) : Promise.resolve().then(() => { localStorage.removeItem(cacheKey(null)); localStorage.removeItem(BASE); });