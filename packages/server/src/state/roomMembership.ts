import { saveRoom } from './recovery'
import { screening } from '../sessions/screening'
import { discardCandidate, type RoomMember, type RoomState } from './RoomState'
import { publicUser } from './publicUser'
import { canPlay, isMatched } from '@local-party/shared'
import type { DisconnectReason, Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { roomStore, hostTransferTimers } from './roomStore'
import { releaseHold, resetMedia, snapshotMedia } from './media'
import { appendMessage } from './chat'
import { endTransferOnLeave, invalidateTransfers } from './transferState'
import { log, roomFields } from '../logger'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
type RoomSocket = Socket<ClientToServerEvents, ServerToClientEvents>
export function sendRemovalLimits(io: RoomServer, room: RoomState) {
  if (!room.hostId) return
  const { banIpMinutes, banNameMinutes } = room.writer.settings
  io.to(room.hostId).emit('removal_limits', banIpMinutes, banNameMinutes)
}

export type LeaveReason =
  DisconnectReason | 'leave' | 'switch' | 'timeout' | 'back'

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
  const recoveryMs =
    host && departure === 'disconnect' && !member.awaitingReceipt
      ? room.writer.settings.hostRecoverySeconds * 1000
      : 0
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
    // The kick handler persists the ban before acknowledging it.
    if (departure !== 'removed') void saveRoom(room)
    return
  }
  if (recoveryMs) {
    const protectedRoom = protectHost(io, room, member, previousMedia)
    void saveRoom(room)
    return protectedRoom
  }
  room.hostId = ''
  freezeHostPlayback(io, room, previousMedia)
  if (!room.users.length) {
    roomStore.scheduleCleanup(room.id)
    void saveRoom(room)
  } else void promoteHost(io, room)
  return undefined
}

export function protectHost(
  io: RoomServer,
  room: RoomState,
  member: RoomMember,
  media: RoomState['media'],
) {
  room.hostId = ''
  freezeHostPlayback(io, room, media)
  io.to(room.id).emit('host_updated', '')
  return reserveHost(
    io,
    room,
    room.writer.settings.hostRecoverySeconds * 1000,
    member.clientId,
  )
}

export function reserveHost(
  io: RoomServer,
  room: RoomState,
  ms: number,
  expectedHostClientId = room.hostMemberId,
) {
  const timer = setTimeout(() => finishProtection(io, room.id, timer), ms)
  hostTransferTimers.set(room.id, {
    timer,
    expectedHostClientId,
    deadline: performance.now() + ms,
  })
  return { roomId: room.id, timer }
}

function freezeHostPlayback(
  io: RoomServer,
  room: RoomState,
  previousMedia: RoomState['media'],
) {
  previousMedia = releaseHold(previousMedia)
  // A new connection cannot inherit permission to auto-publish more videos.
  if (
    room.stream?.playlist &&
    previousMedia.source?.kind === 'online' &&
    previousMedia.source.series
  ) {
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
}

// A delayed timeout from a previous page must not end a later protection.
export function finishProtection(
  io: RoomServer,
  id: string,
  timer: NodeJS.Timeout,
) {
  const room = roomStore.getRoom(id)
  if (!room || hostTransferTimers.get(id)?.timer !== timer) return
  roomStore.cancelHostProtection(id)
  if (!room.users.length) roomStore.scheduleCleanup(id)
  else void promoteHost(io, room)
}

export function activeProtection(io: RoomServer, room: RoomState) {
  const protection = hostTransferTimers.get(room.id)
  if (protection && performance.now() >= protection.deadline) {
    finishProtection(io, room.id, protection.timer)
    return undefined
  }
  return protection
}

export function promoteHost(
  io: RoomServer,
  current: RoomState,
  selected?: RoomMember,
) {
  const confirmed = current.users.filter(member => !member.awaitingReceipt)
  const host =
    selected ??
    confirmed.find(user => canPlay(user, current.media)) ??
    confirmed[0]
  // With only provisional seats, the first receipt resumes election.
  if (!host) return saveRoom(current)
  const media = releaseHold(snapshotMedia(current))
  const needsSource = media.source && !canPlay(host, media)
  invalidateTransfers(io, current.id)
  current.hostId = host.id
  current.hostMemberId = host.clientId
  sendRemovalLimits(io, current)
  if (!needsSource && media.playback) {
    const revision = media.revision + 1
    for (const user of current.users) {
      discardCandidate(user)
      delete user.subtitleUpload
      delete user.followDetail
      if (isMatched(user, media)) user.matchedRevision = revision
    }
    delete host.followState
    if (current.stream) {
      delete current.stream.pending
      delete current.stream.playlist
      delete current.stream.failedIndex
    }
    if (media.source?.kind === 'online') delete media.source.series
    current.media = {
      ...media,
      revision,
      playback: {
        ...media.playback,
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
    ...roomFields(current, host),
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
    username: host.username,
    alias: host.alias,
    content: needsSource ? '已成为房主，请重新选片' : '已成为房主',
  })
  return saveRoom(current)
}
