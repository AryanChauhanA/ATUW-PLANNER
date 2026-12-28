import { oneTimeEnd } from './taskTime.js'

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const weeklyStart = task => days.indexOf(task.day) * 1440 + Number(task.hour) * 60
const valid = task => days.includes(task.day) && Number.isFinite(Number(task.hour)) && Number.isFinite(Number(task.duration)) && Number(task.duration) > 0

// Use elapsed instants for dated tasks. For a routine, inspect the actual local
// calendar occurrence at/before the comparison window and the following week.
function routineOverlaps(routine, from, to) {
  if (from >= to) return false
  const reference = new Date(from)
  const delta = (reference.getDay() - days.indexOf(routine.day) + 7) % 7
  const occurrence = offset => {
    const date = new Date(reference)
    date.setHours(0, 0, 0, 0)
    date.setDate(date.getDate() - delta + offset)
    date.setHours(Number(routine.hour), 0, 0, 0)
    return date.getTime()
  }
  const offset = occurrence(0) > from ? -7 : 0
  return [occurrence(offset), occurrence(offset + 7)].some(start => start < to && start + Number(routine.duration) * 60000 > from)
}

export function tasksOverlap(candidate, existing, now = new Date()) {
  if (!valid(candidate) || !valid(existing)) return false
  const aOnce = candidate.isRoutine === false, bOnce = existing.isRoutine === false
  if (aOnce && bOnce) {
    const aEnd = oneTimeEnd(candidate), bEnd = oneTimeEnd(existing)
    const aStart = aEnd - Number(candidate.duration) * 60000, bStart = bEnd - Number(existing.duration) * 60000
    return aStart < bEnd && aEnd > bStart
  }
  if (aOnce || bOnce) {
    const once = aOnce ? candidate : existing, routine = aOnce ? existing : candidate
    const end = oneTimeEnd(once), start = end - Number(once.duration) * 60000
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false
    // A newly created routine must not conflict with its hypothetical past
    // occurrences. Keep genuine overlap with an ongoing/future dated task.
    return routineOverlaps(routine, aOnce ? start : Math.max(start, now.getTime()), end)
  }
  const start = weeklyStart(candidate), other = weeklyStart(existing)
  return [-10080, 0, 10080].some(offset => start < other + offset + Number(existing.duration) && start + Number(candidate.duration) > other + offset)
}

export const findTaskConflict = (tasks, candidate, editingId, now = new Date()) => tasks.find(task => task.id !== editingId && tasksOverlap(candidate, task, now))
