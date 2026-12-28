export function oneTimeEnd(task) {
  if (task.isRoutine !== false) return NaN
  const start = new Date(`${task.targetDate}T00:00:00`)
  start.setHours(Number(task.hour), 0, 0, 0)
  return start.getTime() + Number(task.duration) * 60000
}

export const isOneTimeExpired = (task, now) => Number.isFinite(oneTimeEnd(task)) && oneTimeEnd(task) <= now.getTime()

// Projection only: task storage, completions and streak history are never changed.
// An ended occurrence remains in every week it actually overlaps, including its
// ending week. Midnight endpoints are exclusive, so there is no phantom tail.
export function taskSegmentsForWeek(tasks, now, startOfWeek = 'Monday') {
  const days = startOfWeek === 'Sunday'
    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const index = startOfWeek === 'Sunday' ? now.getDay() : (now.getDay() + 6) % 7
  const weekStart = new Date(now)
  weekStart.setHours(0, 0, 0, 0)
  weekStart.setDate(weekStart.getDate() - index)
  return tasks.flatMap(task => {
    const firstDay = days.indexOf(task.day)
    if (task.isRoutine !== false) {
      let remaining = Math.min(Number(task.duration), 10080), hour = Number(task.hour), offset = 0
      const result = []
      while (firstDay >= 0 && remaining > 0 && offset < 8) {
        const duration = Math.min(remaining, (24 - hour) * 60)
        if (!Number.isFinite(duration) || duration <= 0) break
        result.push({ task, dayIndex: (firstDay + offset) % 7, hour, duration, segment: offset })
        remaining -= duration
        hour = 0
        offset++
      }
      return result
    }
    const end = oneTimeEnd(task)
    const start = end - Number(task.duration) * 60000
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return []
    const result = []
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      const dayStart = new Date(weekStart)
      dayStart.setDate(dayStart.getDate() + dayIndex)
      const dayEnd = new Date(dayStart)
      dayEnd.setDate(dayEnd.getDate() + 1)
      const from = Math.max(start, dayStart.getTime()), to = Math.min(end, dayEnd.getTime())
      if (from >= to) continue
      const segmentStart = new Date(from), segmentEnd = new Date(to)
      const minutes = segmentStart.getHours() * 60 + segmentStart.getMinutes()
      const endMinutes = to === dayEnd.getTime() ? 1440 : segmentEnd.getHours() * 60 + segmentEnd.getMinutes()
      // The grid has 24 wall-clock rows. A repeated DST hour cannot be drawn
      // twice; keep a visible block while using exact timestamps for membership.
      const duration = endMinutes > minutes ? endMinutes - minutes : Math.min((to - from) / 60000, 1440 - minutes)
      result.push({ task, dayIndex, hour: minutes / 60, duration, segment: dayIndex })
    }
    return result
  })
}
