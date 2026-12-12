import { isReady } from '@local-party/shared'
import type { DisconnectReason, Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { roomStore, hostTransferTimers } from './roomStore'
import { resetMedia, snapshotMedia } from './media'
import { appendMessage } from './chat'
import { endTransferOnLeave } from './transferState'
import { log, logRef, memberNumber } from '../logger'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
type RoomSocket = Socket<ClientToServerEvents, ServerToClientEvents>
const HOST_RECOVERY_MS = 5000

export function leaveRoom(
  io: RoomServer,
  socket: RoomSocket,
  reason: DisconnectReason | 'leave' | 'switch' = 'transport close',
) {
  const room = roomStore.findRoomByUserSocketId(socket.id)
  if (!room) return
  const previousMedia = snapshotMedia(room)
  const member = roomStore.removeMember(room, socket.id)
  if (!member) return
  const host = room.hostId === socket.id
  const recoveryMs =
    reason === 'leave' || reason === 'switch' ? 0 : HOST_RECOVERY_MS
  log('room.left', {
    room: logRef(room),
    member: memberNumber(room, member.clientId),
    host,
    reason,
    members: room.users.length,
    recoveryMs: host ? recoveryMs : undefined,
  })
  endTransferOnLeave(io, room.id, socket.id)
  socket.leave(room.id)
  io.to(room.id).emit('user_left', socket.id)
  if (!host) {
    if (!room.users.length && !hostTransferTimers.has(room.id))
      roomStore.scheduleCleanup(room.id)
    return
  }
  roomStore.cancelHostProtection(room.id)
  // Freeze the authoritative position until a host is available.
  if (previousMedia.playback) {
    room.media = {
      ...previousMedia,
      playback: {
        ...previousMedia.playback,
        state: 'waiting',
        sequence: previousMedia.playback.sequence + 1,
      },
    }
    io.to(room.id).emit('playback_updated', room.media.playback!)
  }
  const promote = () => {
    const current = roomStore.getRoom(room.id)
    if (!current || hostTransferTimers.get(room.id)?.timer !== timer) return
    hostTransferTimers.delete(room.id)
    if (!current.users.length) {
      roomStore.scheduleCleanup(room.id)
      return
    }
    const matching = current.users.find(user => isReady(user, current.media))
    const host = matching ?? current.users[0]
    current.hostId = host.id
    current.hostMemberId = host.clientId
    if (matching && current.media.playback) {
      const revision = current.media.revision + 1
      if (current.stream) delete current.stream.pending
      current.media = {
        ...current.media,
        revision,
        playback: {
          ...current.media.playback,
          revision,
          sequence: 0,
          state: 'paused',
          kind: 'restore',
          sampledAt: Date.now(),
        },
      }
    } else resetMedia(current, null)
    log('room.host_changed', {
      room: logRef(current),
      member: memberNumber(current, host.clientId),
      revision: current.media.revision,
      keptMedia: !!current.media.source,
    })
    io.to(current.id).emit('host_updated', host.id)
    io.to(current.id).emit('media_updated', snapshotMedia(current))
    appendMessage(io, current, {
      type: 'system',
      kind: 'host',
      content: `房主已移交给 ${host.username}`,
    })
  }
  const timer = setTimeout(promote, recoveryMs)
  hostTransferTimers.set(room.id, {
    timer,
    expectedHostClientId: member.clientId,
  })
}
