import type { User } from '@local-party/shared'

// Keep the wire representation independent of fields added to the server model.
export function publicUser(user: User): User {
  const {
    id,
    username,
    clientId,
    roomId,
    followState,
    matchedRevision,
    playbackStatus,
  } = user
  const result: User = { id, username, alias: user.alias, clientId, roomId }
  if (user.awaitingReceipt) result.awaitingReceipt = true
  if (followState) result.followState = followState
  if (user.followDetail) result.followDetail = user.followDetail
  if (matchedRevision !== undefined) {
    result.matchedRevision = matchedRevision
    if (playbackStatus) result.playbackStatus = playbackStatus
  }
  return result
}
