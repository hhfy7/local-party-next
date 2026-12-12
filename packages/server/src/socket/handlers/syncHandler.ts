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
import { log, logRef, logRejections, memberNumber } from '../../logger'
import {
  MAX_CONTENT_LEN,
  MAX_SUBTITLE_BYTES,
  roomFile,
  sameFile,
  formatDuration,
  isActiveShare,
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
    const frozen = updateDevice(room, user, data)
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
    user.followState = status
    log('media.follow', {
      room: logRef(room),
      member: memberNumber(room, user.clientId),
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
    io.to(room.id).emit('playback_updated', playback)
    if (playback.kind !== 'heartbeat')
      log('media.playback', {
        room: logRef(room),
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
      username: user?.username,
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
    const subtitle = data?.subtitle
    if (
      !room ||
      room.hostId !== socket.id ||
      !room.media.source ||
      (room.media.source.kind === 'online' &&
        room.media.source.player === 'youtube') ||
      data?.revision !== room.media.revision ||
      (subtitle !== null &&
        (!subtitle ||
          typeof subtitle.name !== 'string' ||
          !subtitle.name ||
          subtitle.name.length > 255 ||
          typeof subtitle.content !== 'string' ||
          !subtitle.content.startsWith('WEBVTT') ||
          !/\d{2}:\d{2}[.:]\d{3}\s+-->\s+/.test(subtitle.content) ||
          Buffer.byteLength(subtitle.content) > MAX_SUBTITLE_BYTES))
    ) {
      reply({
        success: false,
        code: 'invalid_media',
        error: '当前影片或字幕无效',
      })
      return
    }
    room.media = {
      ...room.media,
      subtitle: subtitle && { name: subtitle.name, content: subtitle.content },
    }
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    appendMessage(io, room, {
      type: 'system',
      kind: 'subtitle',
      username: room.users.find(user => user.id === socket.id)?.username,
      content: subtitle ? `房主上传了字幕: ${subtitle.name}` : '房主已移除字幕',
    })
    reply({ success: true })
  })

  socket.on('send_message', (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (
      !room ||
      !user ||
      !data ||
      typeof data.content !== 'string' ||
      !data.content.trim() ||
      typeof data.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,128}$/.test(data.id)
    ) {
      reply({ success: false })
      return
    }
    const id = user.clientId + ':' + data.id
    const receipts = (room.chatReceipts ??= new Map())
    const now = Date.now()
    // Keep acknowledgement IDs beyond the visible history; retries do not duplicate messages.
    for (const [key, time] of receipts) {
      if (now - time > 15 * 60_000) receipts.delete(key)
      else break
    }
    if (
      !receipts.has(id) &&
      !room.messages.some(message => message.id === id)
    ) {
      receipts.set(id, now)
      while (receipts.size > 2048)
        receipts.delete(receipts.keys().next().value!)
      appendMessage(
        io,
        room,
        {
          type: 'text',
          memberId: user.clientId,
          username: user.username,
          content: data.content.trim().substring(0, MAX_CONTENT_LEN),
        },
        id,
      )
    }
    reply({ success: true })
  })

  socket.on('clear_chat_history', () => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return
    room.messages = room.messages.filter(isActiveShare)
    io.to(room.id).emit('chat_cleared')
  })
}
