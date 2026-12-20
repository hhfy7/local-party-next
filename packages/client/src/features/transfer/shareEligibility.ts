import { activeShareFor, isMatched, type User } from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'

export function sameRecipient(user: User, peer: User) {
  return (
    user.id === peer.id &&
    user.clientId === peer.clientId &&
    user.username === peer.username
  )
}

export function shareEligibility(
  user: User,
  { hostId, media, messages }: Pick<AppState, 'hostId' | 'media' | 'messages'>,
) {
  if (user.id === hostId || user.awaitingReceipt) return 'unavailable'
  if (activeShareFor(messages, user.clientId)) return 'busy'
  if (isMatched(user, media)) return 'matched'
  return 'eligible'
}
