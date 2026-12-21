import { ROOM_CAPACITY } from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'

// Use the confirmed client identities, not the sockets seen during reconnect.
export function companionCount({
  users,
  currentUser,
}: Pick<AppState, 'users' | 'currentUser'>) {
  const others = new Set<string>()
  for (const user of users) {
    if (!user.awaitingReceipt && user.clientId !== currentUser?.clientId)
      others.add(user.clientId)
  }
  return Math.min(ROOM_CAPACITY - 1, others.size)
}

export function hasCompany(state: AppState) {
  return companionCount(state) > 0
}
