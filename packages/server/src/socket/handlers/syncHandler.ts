import { saveRoom } from '../../state/recovery'
import { screening } from '../../sessions/screening'
import { appendSubtitle } from '../../state/subtitle'
import { publicUser } from '../../state/publicUser'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FileIdentity,
  PlaybackCommand,
} from '@local-party/shared'
import { invalidateTransfers } from '../../state/transferState'
import { roomStore } from '../../state/roomStore'
import { appendMessage } from '../../state/chat'
import {
  recordPlayback,
  updateDevice,
  resetMedia,
  snapshotMedia,
} from '../../state/media'
import { log, roomFields, logRejections } from '../../logger'
import {
  SUBTITLE_CHUNK_BYTES,
  roomFile,
  sameFile,
  formatDuration,
} from '@local-party/shared'

function validIdentity(file: FileIdentity) {
  return (
    !!file &&
    typeof file.fileName === 'string' &&
    file.fileName.length > 0 &&
    file.fileName.length <= 255 &&
    Number.isSafeInteger(file.fileSize) &&
    file.fileSize > 0 &&
    typeof file.fileHash === 'string' &&
    /^[a-f0-9]{64}$/.test(file.fileHash)
  )
}
function validCommand(command: PlaybackCommand) {
  return (
    !!command &&
    Number.isSafeInteger(command.revision) &&
    (command.capturedAt === undefined ||
      (Number.isFinite(command.capturedAt) && command.capturedAt >= 0)) &&
    Number.isFinite(command.timestamp) &&
    command.timestamp >= 0 &&
    Number.isFinite(command.rate) &&
    command.rate >= 0.25 &&
    command.rate <= 4 &&
    ['playing', 'paused', 'waiting', 'ended'].includes(command.state) &&
    [
      'play',
      'pause',
      'seek',
      'heartbeat',
      'restore',
      'rate',
      'waiting',
      'ended',
    ].includes(command.kind)
  )
}

export function registerSyncHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  socket.on('publish_file', data => {
    const room = currentRoom()
    if (
      !room ||
      room.hostId !== socket.id ||
      data?.revision !== room.media.revision ||
      !data.requestId ||
      room.resumeTokens.get(room.hostMemberId)?.requestId !== data.requestId
    )
      return
    if (data.file !== null && !validIdentity(data.file)) return
    const old = roomFile(room.media)
    if (!data.file && !room.media.source) return
    if (data.file && sameFile(data.file, old)) return
    const file = data.file && {
      fileName: data.file.fileName,
      fileSize: data.file.fileSize,
      fileHash: data.file.fileHash,
    }
    invalidateTransfers(io, room.id)
    resetMedia(room, file && { kind: 'file', file })
    const host = room.users.find(member => member.id === socket.id)!
    screening(room).media(host, true)
    void saveRoom(room)
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    for (const member of room.users)
      io.to(room.id).emit('user_updated', publicUser(member))
  })

  socket.on('report_file_match', data => {
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (
      !room ||
      !user ||
      !roomFile(room.media) ||
      data?.revision !== room.media.revision ||
      typeof data.matched !== 'boolean'
    )
      return
    if (data.matched) {
      if (!['ready', 'failed', 'loading'].includes(data.status)) return
      if (
        data.status === 'ready' &&
        (!Number.isFinite(data.duration) || data.duration <= 0)
      )
        return
    }
    const before = user.playbackStatus
    const frozen = updateDevice(room, user, data)
    if (before !== user.playbackStatus) screening(room).media(user, false)
    if (frozen) io.to(room.id).emit('playback_updated', frozen)
    io.to(room.id).emit('user_updated', publicUser(user))
  })

  socket.on('update_follow_state', data => {
    const status = data?.status
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (
      !room ||
      data?.revision !== room.media.revision ||
      !user ||
      room.hostId === socket.id ||
      ![
        'following',
        'paused',
        'unsupportedRate',
        'blocked',
        'waiting',
        'offline',
        'unmatched',
      ].includes(status) ||
      user.followState === status
    )
      return
    screening(room).playback.discardSample(user)
    user.followState = status
    log('media.follow', {
      ...roomFields(room, user),
      revision: room.media.revision,
      state: status,
    })
    io.to(room.id).emit('user_updated', publicUser(user))
  })

  socket.on('playback_command', command => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id || !validCommand(command)) return
    const playback = recordPlayback(room, command)
    if (!playback) return
    screening(room).playback.hostUpdate()
    if (command.kind !== 'heartbeat') void saveRoom(room)
    io.to(room.id).emit('playback_updated', playback)
    if (playback.kind !== 'heartbeat')
      log('media.playback', {
        ...roomFields(
          room,
          room.users.find(u => u.id === room.hostId),
        ),
        revision: playback.revision,
        sequence: playback.sequence,
        action: playback.kind,
        state: playback.state,
      })
    if (!['play', 'pause', 'seek'].includes(command.kind)) return
    const user = room.users.find(member => member.id === socket.id)
    const content =
      command.kind === 'play'
        ? '开始了播放'
        : command.kind === 'pause'
          ? '暂停了视频'
          : `跳转到了 ${formatDuration(playback.timestamp)}`
    appendMessage(io, room, {
      type: 'system',
      kind: 'playback',
      ...(user && { username: user.username }),
      content,
    })
  })

  socket.on('measure_latency', reply => {
    if (typeof reply === 'function') reply(Date.now())
  })

  socket.on('sync_subtitle', (data, ack) => {
    if (typeof ack !== 'function') return
    const room = currentRoom()
    const reply = logRejections('sync_subtitle', room, ack)
    const owner = room?.users.find(user => user.id === socket.id)
    const invalid = () =>
      reply({
        success: false,
        code: 'invalid_media',
        error: '当前影片或字幕无效',
      })
    if (
      !room ||
      !owner ||
      owner.awaitingReceipt ||
      room.hostId !== socket.id ||
      !room.media.source ||
      (room.media.source.kind === 'online' &&
        room.media.source.player === 'youtube') ||
      data?.revision !== room.media.revision
    )
      return invalid()
    const result = appendSubtitle(room, owner, data.subtitle)
    if (!result) return invalid()
    reply({ success: true, version: result.version })
    if (!result.done) return
    const subtitle = room.media.subtitle
    const user = room.users.find(member => member.id === socket.id)
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    appendMessage(io, room, {
      type: 'system',
      kind: 'subtitle',
      ...(user && { username: user.username }),
      content: subtitle ? `房主上传了字幕: ${subtitle.name}` : '房主已移除字幕',
    })
  })

  socket.on('read_subtitle', (data, ack) => {
    if (typeof ack !== 'function') return
    const room = currentRoom()
    const member = room?.users.find(user => user.id === socket.id)
    const offset = data?.offset
    if (
      !room ||
      !member ||
      member.awaitingReceipt ||
      !room.subtitleBytes ||
      data?.revision !== room.media.revision ||
      data.version !== room.media.subtitle?.version ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= room.subtitleBytes.length ||
      offset % SUBTITLE_CHUNK_BYTES !== 0
    ) {
      return ack({ success: false, code: 'invalid_media', error: '字幕已失效' })
    }
    ack({
      success: true,
      chunk: room.subtitleBytes.subarray(offset, offset + SUBTITLE_CHUNK_BYTES),
    })
  })
}
