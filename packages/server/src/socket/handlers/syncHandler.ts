import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FileIdentity,
  PlaybackCommand,
} from '@local-party/shared'
import { roomStore } from '../../state/roomStore'
import { appendMessage } from '../../state/chat'
import { recordPlayback, resetMedia, snapshotMedia } from '../../state/media'
import { MAX_CONTENT_LEN, formatDuration } from '../../utils/socketHelpers'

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
    typeof command.paused === 'boolean' &&
    ['play', 'pause', 'seek', 'heartbeat', 'restore'].includes(command.kind) &&
    (command.kind !== 'play' || !command.paused) &&
    (command.kind !== 'pause' || command.paused)
  )
}

export function registerSyncHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  socket.on('update_media', data => {
    if (
      !data ||
      (data.file !== null &&
        (!validIdentity(data.file) ||
          !Number.isFinite(data.duration) ||
          data.duration! < 0))
    )
      return
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (!room || !user) return
    if (data.file)
      Object.assign(user, data.file, { videoDuration: data.duration })
    else {
      delete user.fileName
      delete user.fileSize
      delete user.fileHash
      delete user.videoDuration
    }
    if (room.hostId === socket.id) {
      const old = room.media.file
      if (
        old?.fileHash !== data.file?.fileHash ||
        old?.fileSize !== data.file?.fileSize
      ) {
        resetMedia(room, data.file)
        io.to(room.id).emit('media_updated', snapshotMedia(room))
      } else if (old && data.file && old.fileName !== data.file.fileName) {
        room.media = { ...room.media, file: data.file }
        io.to(room.id).emit('media_updated', snapshotMedia(room))
      }
    }
    io.to(room.id).emit('user_updated', user)
  })

  socket.on('playback_command', command => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id || !validCommand(command)) return
    const playback = recordPlayback(room, command)
    if (!playback) return
    io.to(room.id).emit('playback_updated', playback)
    if (command.kind === 'heartbeat' || command.kind === 'restore') return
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
    if (typeof reply === 'function') reply()
  })

  socket.on('sync_subtitle', (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const subtitle = data?.subtitle
    if (
      !room ||
      room.hostId !== socket.id ||
      !room.media.file ||
      data?.revision !== room.media.revision ||
      !subtitle ||
      typeof subtitle.name !== 'string' ||
      !subtitle.name ||
      subtitle.name.length > 255 ||
      typeof subtitle.content !== 'string' ||
      !subtitle.content.startsWith('WEBVTT') ||
      subtitle.content.length > 500_000
    ) {
      reply({ success: false, error: '当前影片或字幕无效' })
      return
    }
    room.media = { ...room.media, subtitle }
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    appendMessage(io, room, {
      type: 'system',
      kind: 'subtitle',
      username: room.users.find(user => user.id === socket.id)?.username,
      content: `房主上传了字幕: ${subtitle.name}`,
    })
    reply({ success: true })
  })

  socket.on('send_message', content => {
    if (typeof content !== 'string' || !content.trim()) return
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (!room || !user) return
    appendMessage(io, room, {
      type: 'text',
      memberId: user.clientId,
      username: user.username,
      content: content.trim().substring(0, MAX_CONTENT_LEN),
    })
  })

  socket.on('clear_chat_history', () => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return
    room.messages = []
    io.to(room.id).emit('chat_cleared')
  })
}
