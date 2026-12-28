import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const source = await readFile(new URL('./src/utils/taskStore.js', import.meta.url), 'utf8');
function makeHarness() {
    const state = { user: 'A', online: false, rows: new Map(), storage: new Map(), selectWait: null, upsertWait: null };
    const localStorage = { getItem: key => state.storage.get(key) ?? null, setItem: (key, value) => state.storage.set(key, value) };
    const supabase = { auth: { getSession: async () => ({ data: { session: state.user ? { user: { id: state.user } } : null } }) }, from: () => ({
        select: () => ({ eq: async (_column, userId) => { const data = [...state.rows.values()].filter(row => row.user_id === userId); if (state.selectWait) await state.selectWait(userId); return state.online ? { data, error: null } : { error: 'offline' }; } }),
        upsert: async rows => { if (state.upsertWait) await state.upsertWait(); if (!state.online) return { error: 'offline' }; rows.forEach(row => state.rows.set(row.id, row)); return { error: null }; },
        delete: () => ({ eq: (_column, userId) => ({ in: async (_id, ids) => { if (!state.online) return { error: 'offline' }; ids.forEach(id => { if (state.rows.get(id)?.user_id === userId) state.rows.delete(id); }); return { error: null }; } }) })
            }) };
            const context = { localStorage, supabase, console: { error: () => {} } };
            vm.runInNewContext(source.replace(/^import[^\n]*\n/, '').replaceAll('export const ', 'const ') + '\nglobalThis.api = { readTasks, saveTasks, loadTasks, syncTasks };', context);
            return { state, ...context.api };
        }

    
test('offline edits and deletes survive until reconnect', async () => { const h = makeHarness(); const task = { id: 'a1', day: 1, hour: 9, duration: 1, title: 'offline' }; h.saveTasks('A', [task], ['a1']); await h.syncTasks('A'); assert.equal(h.readTasks('A')[0].title, 'offline'); assert.match(h.state.storage.get('atuw_tasks:pending:A'), /a1/); h.state.online = true; await h.syncTasks('A'); assert.equal(h.state.rows.get('a1').metadata.title, 'offline'); assert.equal((await h.loadTasks('A'))[0].title, 'offline'); h.state.online = false; h.saveTasks('A', [], [], ['a1']); await h.syncTasks('A'); assert.equal(h.state.rows.has('a1'), true); h.state.online = true; await h.syncTasks('A'); assert.equal(h.state.rows.has('a1'), false); });
test('account switch ignores stale pull and does not block the next account', async () => { const h = makeHarness(); h.state.online = true; h.state.rows.set('a1', { id: 'a1', user_id: 'A', day: 1, hour: 9, metadata: { title: 'A' } }); h.state.rows.set('b1', { id: 'b1', user_id: 'B', day: 1, hour: 9, metadata: { title: 'B' } }); let release, started; const ready = new Promise(resolve => { started = resolve; }); h.state.selectWait = id => id === 'A' ? (started(), new Promise(resolve => { release = resolve; })) : Promise.resolve(); const old = h.loadTasks('A'); await ready; h.state.user = 'B'; const fresh = await Promise.race([h.loadTasks('B'), new Promise((_, reject) => setTimeout(() => reject(new Error('B blocked')), 500))]); assert.equal(fresh[0].title, 'B'); release(); await old; assert.equal(h.readTasks('A').length, 0); assert.equal(h.readTasks('B')[0].title, 'B'); });