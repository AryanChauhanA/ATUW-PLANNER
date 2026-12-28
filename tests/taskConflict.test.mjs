import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tasksOverlap, findTaskConflict } from '../src/utils/taskConflict.js'
import { oneTimeEnd, taskSegmentsForWeek } from '../src/utils/taskTime.js'

process.env.TZ = 'UTC'
const overnight = Object.freeze({ id: 'old', title: 'Sunday overnight', day: 'Sun', hour: 21, duration: 540, isRoutine: false, targetDate: '2026-12-27' })
const monday = new Date('2026-12-28T00:30:00Z')
const routine = (fields = {}) => ({ day: 'Sun', hour: 22, duration: 60, isRoutine: true, ...fields })
const once = (fields = {}) => ({ ...routine(), isRoutine: false, targetDate: '2027-01-03', ...fields })

test('Sunday 9 PM to Monday 6 AM stays through its ending week without blocking the following Sunday 10 PM', () => {
  assert.equal(new Date(oneTimeEnd(overnight)).toISOString(), '2026-12-28T06:00:00.000Z')
  for (const date of ['2026-12-28T00:30:00Z', '2027-01-03T23:59:00Z']) {
    assert.equal(taskSegmentsForWeek([overnight], new Date(date)).length, 1)
    assert.equal(tasksOverlap(once(), overnight, new Date(date)), false)
    assert.equal(tasksOverlap(routine(), overnight, new Date(date)), false)
  }
  assert.equal(taskSegmentsForWeek([overnight], new Date('2027-01-04T00:00:00Z')).length, 0)
})

test('a new routine compares real future occurrences even while the old dated task is still in progress', () => {
  assert.equal(tasksOverlap(routine(), overnight, monday), false)
  assert.equal(tasksOverlap(routine({ day: 'Mon', hour: 5 }), overnight, monday), true)
  assert.equal(tasksOverlap(routine({ day: 'Mon', hour: 6 }), overnight, monday), false)
  assert.equal(tasksOverlap(routine(), { ...overnight, targetDate: '2027-01-03' }, monday), true)
})

test('dated tasks compare exact calendar dates and half-open intervals', () => {
  assert.equal(tasksOverlap(once({ targetDate: '2026-12-27' }), overnight, monday), true)
  assert.equal(tasksOverlap(once({ day: 'Mon', hour: 5, targetDate: '2026-12-28' }), overnight, monday), true)
  assert.equal(tasksOverlap(once({ day: 'Mon', hour: 6, targetDate: '2026-12-28' }), overnight, monday), false)
  assert.equal(tasksOverlap(once(), overnight, monday), false)
})

test('one-time versus recurring collisions use actual adjacent calendar occurrences', () => {
  const recurring = routine({ hour: 21, duration: 540 })
  assert.equal(tasksOverlap(once({ day: 'Mon', hour: 5, targetDate: '2027-01-04' }), recurring, monday), true)
  assert.equal(tasksOverlap(once({ day: 'Mon', hour: 6, targetDate: '2027-01-04' }), recurring, monday), false)
  assert.equal(tasksOverlap(once({ day: 'Sat', hour: 22, targetDate: '2027-01-02', duration: 120 }), routine({ hour: 0 }), monday), false)
})

test('routine-to-routine week wrap and long dated intervals retain genuine conflicts', () => {
  const recurring = routine({ hour: 21, duration: 540 })
  assert.equal(tasksOverlap(routine({ day: 'Mon', hour: 5 }), recurring, monday), true)
  assert.equal(tasksOverlap(routine({ day: 'Mon', hour: 6 }), recurring, monday), false)
  assert.equal(tasksOverlap(once({ duration: 9 * 1440 }), routine({ day: 'Fri', hour: 12 }), monday), true)
})

test('DST mixed conflicts compare elapsed end times rather than a repeated weekday offset', () => {
  process.env.TZ = 'America/New_York'
  try {
    const recurring = routine({ day: 'Sat', hour: 21, duration: 540 })
    assert.equal(tasksOverlap(once({ day: 'Sun', hour: 6, targetDate: '2026-03-08' }), recurring), true)
    assert.equal(tasksOverlap(once({ day: 'Sun', hour: 7, targetDate: '2026-03-08' }), recurring), false)
    assert.equal(tasksOverlap(once({ day: 'Sun', hour: 5, targetDate: '2026-11-01' }), recurring), false)
  } finally { process.env.TZ = 'UTC' }
})

test('editing ignores only the same task ID and conflict queries never mutate tasks or history', () => {
  const tasks = Object.freeze([overnight])
  const candidate = once({ day: 'Mon', hour: 5, targetDate: '2026-12-28' })
  assert.equal(findTaskConflict(tasks, candidate, undefined, monday), overnight)
  assert.equal(findTaskConflict(tasks, candidate, 'old', monday), undefined)
  assert.equal(findTaskConflict(tasks, once(), undefined, monday), undefined)
  assert.deepEqual(tasks, [overnight])
  assert.equal(tasksOverlap(once({ targetDate: 'invalid' }), overnight, monday), false)
  assert.equal(tasksOverlap(routine({ duration: -1 }), overnight, monday), false)
})
