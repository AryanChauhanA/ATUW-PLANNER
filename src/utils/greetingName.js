const text = value => typeof value === 'string' ? value.trim() : ''

export function greetingName(ownerId, settings, googleName = '') {
  if (ownerId === undefined) return ''
  const custom = text(settings.displayName)
  if (ownerId === null) return custom // Guest naming never reads account identity.
  return custom || text(settings.carriedGuestName) || text(googleName)
}
