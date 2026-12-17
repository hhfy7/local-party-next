import { screening } from '../sessions/screening'
import { discardReturn, type RoomState } from './RoomState'
import { publicUser } from './publicUser'
import { canPlay, isMatched } from '@local-party/shared'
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

export type LeaveReason = DisconnectReason | 'leave' | 'switch' | 'timeout'

export function leaveRoom(
  io: RoomServer,
  socket: RoomSocket,
  reason: LeaveReason = 'transport close',
) {
  const room = roomStore.findRoomByUserSocketId(socket.id)
  if (!room || screening(room).closing) return
  const previousMedia = snapshotMedia(room)
  const member = roomStore.removeMember(room, socket.id)
  if (!member) return
  const host = room.hostId === socket.id
  const departure = room.bannedClients.has(member.clientId)
    ? 'removed'
    : reason === 'leave' || reason === 'switch' || reason === 'timeout'
      ? reason
      : 'disconnect'
  const recoveryMs = departure === 'disconnect' ? HOST_RECOVERY_MS : 0
  screening(room).leave(member, departure, reason, recoveryMs)
  const credential = room.resumeTokens.get(member.clientId)
  const transient = [
    'transport close',
    'transport error',
    'ping timeout',
  ].includes(reason)
  endTransferOnLeave(
    io,
    room.id,
    socket.id,
    transient &&
      departure === 'disconnect' &&
      !member.awaitingReceipt &&
      credential
      ? { clientId: member.clientId, requestId: credential.requestId }
      : undefined,
  )
  void socket.leave(room.id)
  io.to(room.id).emit('user_left', socket.id)
  if (!host) {
    if (!room.users.length && !hostTransferTimers.has(room.id))
      roomStore.scheduleCleanup(room.id)
    return
  }
  roomStore.cancelHostProtection(room.id)
  // A new connection cannot inherit permission to auto-publish more videos.
  if (
    room.stream?.playlist &&
    previousMedia.source?.kind === 'online' &&
    previousMedia.source.series
  ) {
    discardReturn(room)
    delete room.stream.playlist
    delete room.stream.failedIndex
    delete previousMedia.source.series.nextTitle
    io.to(room.id).emit('media_updated', previousMedia)
  }
  // Freeze the authoritative position until a host is available.
  if (previousMedia.playback) {
    room.media = {
      ...previousMedia,
      playback: {
        ...previousMedia.playback,
        kind: 'waiting',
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
    promoteHost(io, current)
  }
  const timer = setTimeout(promote, recoveryMs)
  hostTransferTimers.set(room.id, {
    timer,
    expectedHostClientId: member.clientId,
  })
}

export function promoteHost(io: RoomServer, current: RoomState) {
  const confirmed = current.users.filter(member => !member.awaitingReceipt)
  const first = confirmed[0]
  if (!first) {
    // Only provisional seats remain. Receipt commits resume the transfer,
    // while expiring the last provisional seat schedules normal cleanup.
    current.hostId = ''
    return
  }
  const matching = confirmed.find(user => canPlay(user, current.media))
  const host = matching ?? first
  current.hostId = host.id
  current.hostMemberId = host.clientId
  if (matching && current.media.playback) {
    const revision = current.media.revision + 1
    for (const user of current.users) {
      if (isMatched(user, current.media)) user.matchedRevision = revision
    }
    if (current.stream) delete current.stream.pending
    if (current.media.source?.kind === 'online')
      delete current.media.source.series
    current.media = {
      ...current.media,
      revision,
      playback: {
        ...current.media.playback,
        revision,
        sequence: 0,
        lastSeek: null,
        state: 'paused',
        kind: 'restore',
        sampledAt: Date.now(),
      },
    }
  } else resetMedia(current, null)
  screening(current).resetPlayback()
  screening(current).event('host', host.clientId)
  log('room.host_changed', {
    room: logRef(current),
    member: memberNumber(current, host.clientId),
    revision: current.media.revision,
    keptMedia: !!current.media.source,
  })
  io.to(current.id).emit('host_updated', host.id)
  io.to(current.id).emit('media_updated', snapshotMedia(current))
  for (const user of current.users)
    io.to(current.id).emit('user_updated', publicUser(user))
  appendMessage(io, current, {
    type: 'system',
    kind: 'host',
    content: `房主已移交给 ${host.username}`,
  })
}
