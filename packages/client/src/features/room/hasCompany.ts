import type { AppState } from '@/stores/useAppStore'

// A reconnect can change the socket id without adding a second viewer.
export function hasCompany({ users, currentUser }: AppState) {
  return users.some(
    user => !user.awaitingReceipt && user.clientId !== currentUser?.clientId,
  )
}
