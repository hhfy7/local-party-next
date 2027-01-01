import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  FileMatch,
  ServerToClientEvents,
  User,
} from '@local-party/shared'
import type { RoomMember, RoomState } from '../state/RoomState'
import {
  followDetailKey,
  FOLLOW_REPORT_TTL_MS,
  type FollowDetail,
} from '@local-party/shared'
import { publicUser } from '../state/publicUser'
import { roomStore } from '../state/roomStore'
import { updateDevice } from '../state/media'
import { screening } from '../sessions/screening'
import { rateLimit } from './rateLimit'

const statusWait = rateLimit<RoomState>(5, 1000)
type Delivery = { revision: number; last?: User; timer?: NodeJS.Timeout }
const deliveries = new WeakMap<RoomMember, Delivery>()

// Both sources can freeze the host clock. Account for the previous device
// state first, then broadcast the resulting clock and public status.
export function applyDeviceReport(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: RoomState,
  user: RoomMember,
  report: FileMatch,
) {
  const next = report.matched ? report.status : undefined
  const changed = user.playbackStatus !== next
  const session = screening(room)
  if (changed) session.playback.beforeDeviceChange(user, next)
  const frozen = updateDevice(room, user, report)
  if (changed) {
    if (room.media.source?.kind === 'online') session.playback.onlineReady(user)
    else session.media(user, false)
  }
  if (frozen) io.to(room.id).emit('playback_updated', frozen)
  publishMemberStatus(io, room, user)
}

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
    last.followState === user.followState &&
    followDetailKey(last.followDetail) === followDetailKey(user.followDetail)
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

const followTimers = new WeakMap<RoomMember, NodeJS.Timeout>()

// Renew locally without broadcasting the same badge on every heartbeat.
// A stale report cannot keep a prior episode or disconnected seat alive.
export function setFollowDetail(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: RoomState,
  user: RoomMember,
  detail?: FollowDetail,
) {
  const changed = followDetailKey(user.followDetail) !== followDetailKey(detail)
  clearTimeout(followTimers.get(user))
  if (!detail) {
    delete user.followDetail
    return changed
  }
  user.followDetail = detail
  if (detail.kind !== 'checking') {
    const revision = room.media.revision
    const timer = setTimeout(() => {
      if (
        room.media.revision !== revision ||
        user.followDetail !== detail ||
        roomStore.findConfirmedMember(user.id)?.user !== user
      )
        return
      user.followDetail = { kind: 'checking' }
      publishMemberStatus(io, room, user)
    }, FOLLOW_REPORT_TTL_MS)
    followTimers.set(user, timer)
  }
  return changed
}
