import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  User,
} from '@local-party/shared'
import type { RoomMember, RoomState } from '../state/RoomState'
import { publicUser } from '../state/publicUser'
import { roomStore } from '../state/roomStore'
import { rateLimit } from './rateLimit'

const statusWait = rateLimit<RoomState>(5, 1000)
type Delivery = { revision: number; last?: User; timer?: NodeJS.Timeout }
const deliveries = new WeakMap<RoomMember, Delivery>()

// Only throttle public snapshots. Playback safety and host selection depend on
// the latest device report even when a burst of updates is still in flight.
export function publishMemberStatus(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: RoomState,
  user: RoomMember,
) {
  const revision = room.media.revision
  let delivery = deliveries.get(user)
  if (!delivery || delivery.revision !== revision) {
    clearTimeout(delivery?.timer)
    delivery = { revision }
    deliveries.set(user, delivery)
  }
  if (delivery.timer) return
  const last = delivery.last
  if (
    last &&
    last.matchedRevision === user.matchedRevision &&
    last.playbackStatus === user.playbackStatus &&
    last.followState === user.followState
  )
    return
  const wait = statusWait(room, user.clientId)
  if (wait) {
    // A new arrival can see an intermediate snapshot. Always publish the
    // final state even if it returns to the last broadcast value.
    delete delivery.last
    const pending = delivery
    pending.timer = setTimeout(() => {
      delete pending.timer
      if (
        room.media.revision === revision &&
        roomStore.findConfirmedMember(user.id)?.user === user
      )
        publishMemberStatus(io, room, user)
    }, wait)
    return
  }
  delivery.last = publicUser(user)
  io.to(room.id).emit('user_updated', delivery.last)
}
