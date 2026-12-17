import type { FollowState } from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'
import type { StreamStatus } from './StreamRecovery'
export function joinedRoom(s: AppState) {
  return s.connected && !!s.currentUser && s.currentUser.id === s.socket?.id
}

// A socket can be connected while the room still belongs to its previous
// connection. Never queue an action to replay after the new snapshot arrives.
export function recoveryReason(
  joined: boolean,
  stream: StreamStatus,
  localError: boolean,
  follow: FollowState,
  interrupted: boolean,
) {
  if (!joined) return 'connection'
  if (stream) return stream
  if (localError) return 'format'
  if (follow === 'blocked') return 'blocked'
  if (follow === 'following' && interrupted) return 'drift'
  return null
}
export type Recovery = ReturnType<typeof recoveryReason>

// Count actual automatic seeks, not samples. The next eligible heartbeat
// must still need a large correction after each of two completed attempts.
export class DriftRecovery {
  private attempts = 0
  get interrupted() {
    return this.attempts >= 3
  }
  reset() {
    this.attempts = 0
  }
  observe(seek: boolean) {
    this.attempts = seek ? this.attempts + 1 : 0
  }
}
