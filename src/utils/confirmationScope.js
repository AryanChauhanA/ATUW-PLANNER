export function captureConfirmationScope(engine, ownerId) {
  if (ownerId === undefined || engine.getOwner() !== ownerId) throw new Error('Workspace changed. Try again.')
  return { ownerId, auth: engine.getAuthVersion(), epoch: engine.getEpoch(ownerId) }
}

export function assertConfirmationScope(engine, scope) {
  if (!scope || engine.getOwner() !== scope.ownerId || engine.getAuthVersion() !== scope.auth || engine.getEpoch(scope.ownerId) !== scope.epoch) {
    throw new Error('Workspace changed while this confirmation was open. Cancel and try again.')
  }
}
