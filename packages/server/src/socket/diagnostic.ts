import type { Diagnostic } from '@local-party/shared'
import { roomStore } from '../state/roomStore'
import { screening } from '../sessions/screening'

// A reconnect owns a new sequence. Keep the rate limit independent from playback and signaling.
export function receiveDiagnostic(socketId: string) {
  let since = 0,
    count = 0,
    seq = 0
  return (d: Diagnostic) => {
    const now = Date.now()
    if (now - since >= 1000) {
      count = 0
      since = now
    }
    if (
      ++count > 12 ||
      !d ||
      !Number.isSafeInteger(d.seq) ||
      d.seq <= seq ||
      JSON.stringify(d).length > 512
    )
      return
    const room = roomStore.findRoomByUserSocketId(socketId)
    const user = room?.users.find(m => m.id === socketId)
    if (
      !room ||
      !user ||
      d.sessionId !== screening(room).id ||
      d.revision !== room.media.revision
    )
      return
    seq = d.seq
    screening(room).report(user, d)
  }
}
