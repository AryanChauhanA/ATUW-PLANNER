import { test } from 'node:test'
import assert from 'node:assert/strict'
import { taskSegmentsForWeek, oneTimeEnd, isOneTimeExpired } from '../src/utils/taskTime.js'
import { harness, completion } from './dataHarness.mjs'
import { component } from './uiHarness.mjs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { toHistory } from '../src/utils/dataModel.js'

process.env.TZ = 'UTC'
const once = (overrides = {}) => ({ id: 'once', title: 'One time', day: 'Sun', hour: 23, duration: 120, isRoutine: false, targetDate: '2026-12-27', ...overrides })
const view = (task, date, week = 'Monday') => taskSegmentsForWeek([task], new Date(date), week)

test('expired one-time tasks stay in their scheduled week, then disappear from the following week', () => {
  const task = once({ day: 'Mon', hour: 9, duration: 60, targetDate: '2026-12-21' })
  assert.equal(isOneTimeExpired(task, new Date('2026-12-22T12:00:00Z')), true)
  assert.equal(view(task, '2026-12-27T23:59:59Z').length, 1)
  assert.equal(view(task, '2026-12-28T00:00:00Z').length, 0)
})

test('overnight continuation remains through its ending week, including after it finishes', () => {
  const task = once()
  for (const now of ['2026-12-28T00:30:00Z', '2026-12-28T01:00:00Z', '2027-01-03T23:59:59Z']) {
    const segments = view(task, now)
    assert.equal(segments.length, 1)
    assert.equal(segments[0].dayIndex, 0)
    assert.equal(segments[0].hour, 0)
    assert.equal(segments[0].duration, 60)
  }
  assert.equal(view(task, '2027-01-04T00:00:00Z').length, 0)
})

test('midnight endpoints do not create a zero-length continuation in the next week', () => {
  const task = once({ duration: 60 })
  assert.equal(new Date(oneTimeEnd(task)).toISOString(), '2026-12-28T00:00:00.000Z')
  assert.equal(view(task, '2026-12-28T00:00:00Z').length, 0)
})

test('Sunday-start weeks retain Saturday overnight continuations only through their ending week', () => {
  const task = once({ day: 'Sat', targetDate: '2026-12-26' })
  assert.equal(view(task, '2026-12-27T12:00:00Z', 'Sunday').length, 1)
  assert.equal(view(task, '2027-01-03T00:00:00Z', 'Sunday').length, 0)
})

test('recurring and legacy-default routines remain across successive week boundaries', () => {
  for (const isRoutine of [true, undefined]) {
    const routine = once({ isRoutine })
    for (const now of ['2026-12-28T12:00:00Z', '2027-01-04T12:00:00Z', '2027-01-11T12:00:00Z']) assert.equal(view(routine, now).length, 2)
    assert.equal(isOneTimeExpired(routine, new Date('2027-01-11T12:00:00Z')), false)
  }
})

test('future one-time tasks and invalid intervals never create current-week blocks', () => {
  assert.equal(view(once({ targetDate: '2027-01-10' }), '2026-12-28T12:00:00Z').length, 0)
  for (const task of [once({ targetDate: 'invalid' }), once({ duration: 0 }), once({ duration: -1 }), once({ duration: NaN })]) assert.equal(view(task, '2026-12-28T12:00:00Z').length, 0)
})

test('spring-forward duration keeps a real Monday continuation instead of dropping it', () => {
  process.env.TZ = 'America/New_York'
  try {
    const task = once({ day: 'Sat', targetDate: '2026-03-07', duration: 1500 })
    assert.equal(new Date(oneTimeEnd(task)).getHours(), 1)
    const result = view(task, '2026-03-09T00:30:00-04:00')
    assert.equal(result.length, 1)
    assert.equal(result[0].dayIndex, 0)
    assert.equal(result[0].duration, 60)
    assert.equal(view(task, '2026-03-16T00:00:00-04:00').length, 0)
  } finally { process.env.TZ = 'UTC' }
})

test('fall-back duration cannot leave a phantom task in a week it never overlaps', () => {
  process.env.TZ = 'America/New_York'
  try {
    const task = once({ day: 'Sat', targetDate: '2026-10-31', duration: 1560 })
    assert.equal(new Date(oneTimeEnd(task)).toISOString(), '2026-11-02T05:00:00.000Z')
    assert.equal(view(task, '2026-11-02T12:00:00-05:00').length, 0)
  } finally { process.env.TZ = 'UTC' }
})

test('active-view expiry is pure and preserves task storage, completion history and streak inputs', () => {
  const h = harness()
  h.switchTo(null)
  const task = Object.freeze(once())
  h.engine.change('tasks', null, task)
  h.engine.change('completions', null, completion(task.id))
  const before = new Map(h.state.storage)
  const tasks = Object.freeze(h.engine.read('tasks', null).map(Object.freeze))
  assert.equal(taskSegmentsForWeek(tasks, new Date('2027-01-04T12:00:00Z')).length, 0)
  assert.deepEqual(h.state.storage, before)
  assert.equal(h.engine.read('completions', null)[0].done, true)
  assert.equal(h.state.calls.length, 0)
})

test('actual heatmap and streak markup are unchanged by expired-task projection at a controlled date', async () => {
  const Grid = await component('src/components/dashboard/ContributionGrid.jsx')
  const h = harness()
  h.switchTo(null)
  h.engine.change('tasks', null, once())
  for (const date of ['2027-01-02', '2027-01-03', '2027-01-04']) h.engine.change('completions', null, { id: date, taskId: 'once', date, done: true })
  const NativeDate = Date
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : ['2027-01-04T12:00:00Z'])) }
    static now() { return NativeDate.parse('2027-01-04T12:00:00Z') }
  }
  try {
    const render = () => renderToStaticMarkup(createElement(Grid, { history: toHistory(h.engine.read('completions', null)) }))
    const before = render()
    assert.equal(taskSegmentsForWeek(h.engine.read('tasks', null), new Date()).length, 0)
    assert.equal(render(), before)
    assert.match(before, /3 Day Streak/)
  } finally { globalThis.Date = NativeDate }
})
