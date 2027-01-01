import { saveRoom } from '../../state/recovery'
import { screening } from '../../sessions/screening'
import { appendSubtitle } from '../../state/subtitle'
import {
  applyDeviceReport,
  publishMemberStatus,
  setFollowDetail,
} from '../memberStatus'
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
import { recordPlayback, resetMedia, snapshotMedia } from '../../state/media'
import { log, roomFields, logRejections } from '../../logger'
import {
  SUBTITLE_CHUNK_BYTES,
  roomFile,
  sameFile,
  formatDuration,
  type FollowDetail,
  FOLLOW_REPORT_TTL_MS,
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
    (command.baseRate === undefined ||
      (Number.isFinite(command.baseRate) &&
        command.baseRate >= 0.5 &&
        command.baseRate <= 2 &&
        command.rate >= 0.5 &&
        command.rate <= 2 &&
        command.rate >= command.baseRate - 0.25 &&
        command.rate <= command.baseRate + 0.5)) &&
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
  const currentMember = () => roomStore.findConfirmedMember(socket.id)
  socket.on('publish_file', (data, ack) => {
    if (typeof ack !== 'function') return
    const { room, user: host } = currentMember() ?? {}
    const reply = logRejections('publish_file', room, ack)
    if (
      !room ||
      !host ||
      room.hostId !== socket.id ||
      !data?.requestId ||
      room.resumeTokens.get(room.hostMemberId)?.requestId !== data.requestId
    )
      return reply({
        success: false,
        code: 'forbidden',
        error: '只有当前房主可以选片',
      })
    if (data.revision !== room.media.revision)
      return reply({
        success: false,
        code: 'invalid_media',
        error: '房间影片已变化，请重新选择',
      })
    if (!validIdentity(data.file))
      return reply({
        success: false,
        code: 'invalid_input',
        error: '视频文件信息无效，请重新选择',
      })
    if (sameFile(data.file, roomFile(room.media)))
      return reply({
        success: true,
        changed: false,
        revision: room.media.revision,
      })

    const { fileName, fileSize, fileHash } = data.file
    invalidateTransfers(io, room.id)
    resetMedia(room, { kind: 'file', file: { fileName, fileSize, fileHash } })
    screening(room).media(host, true)
    void saveRoom(room)
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    for (const member of room.users)
      io.to(room.id).emit('user_updated', publicUser(member))
    reply({ success: true, changed: true, revision: room.media.revision })
  })

  socket.on('request_media', (requestId, ack) => {
    if (typeof ack !== 'function') return
    const member = currentMember()
    if (
      !member ||
      !requestId ||
      member.room.resumeTokens.get(member.user.clientId)?.requestId !==
        requestId
    )
      return ack({
        success: false,
        code: 'forbidden',
        error: '入房请求已失效，请重新进入房间',
      })
    const media = snapshotMedia(member.room)
    socket.emit('media_updated', media)
    ack({ success: true, revision: media.revision })
  })

  socket.on('report_file_match', data => {
    const { room, user } = currentMember() ?? {}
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
    applyDeviceReport(io, room, user, data)
  })

  socket.on('update_follow_state', data => {
    const status = data?.status
    const { room, user } = currentMember() ?? {}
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
      ].includes(status)
    )
      return
    let detail: FollowDetail | undefined
    if (data.detail !== undefined) {
      const { source, playback } = room.media
      const { sequence } = data
      if (
        !data.detail ||
        source?.kind !== 'online' ||
        source.player !== 'native' ||
        !playback ||
        !['playing', 'waiting'].includes(playback.state) ||
        sequence === undefined ||
        !Number.isSafeInteger(sequence) ||
        sequence <
          Math.max(
            0,
            playback.sequence - 1,
            playback.lastSeek?.sequence ?? 0,
          ) ||
        sequence > playback.sequence
      )
        return
      const { kind } = data.detail
      if (kind === 'behind') {
        const seconds = data.detail.seconds
        if (
          status !== 'following' ||
          playback.state !== 'playing' ||
          !Number.isSafeInteger(seconds) ||
          seconds < 2 ||
          seconds > 3600 ||
          seconds % 2 !== 0 ||
          room.playbackAt === undefined ||
          performance.now() - room.playbackAt >= FOLLOW_REPORT_TTL_MS
        )
          return
        detail = { kind, seconds }
      } else if (
        (status === 'waiting' &&
          (kind === 'waitingForHost' || kind === 'buffering')) ||
        (status === 'following' && kind === 'checking')
      )
        detail = { kind }
      else return
    }
    const changed = setFollowDetail(io, room, user, detail)
    if (user.followState === status) {
      if (changed) publishMemberStatus(io, room, user)
      return
    }
    screening(room).playback.discardSample(user)
    user.followState = status
    log('media.follow', {
      ...roomFields(room, user),
      revision: room.media.revision,
      state: status,
    })
    publishMemberStatus(io, room, user)
  })

  socket.on('playback_command', command => {
    const { room, user } = currentMember() ?? {}
    if (!room || !user || room.hostId !== socket.id || !validCommand(command))
      return
    const previous = room.media.playback
    const playback = recordPlayback(room, command)
    if (!playback) return
    screening(room).playback.hostUpdate(previous)
    if (command.kind !== 'heartbeat') void saveRoom(room)
    io.to(room.id).emit('playback_updated', playback)
    if (playback.kind !== 'heartbeat')
      log('media.playback', {
        ...roomFields(room, user),
        revision: playback.revision,
        sequence: playback.sequence,
        action: playback.kind,
        state: playback.state,
      })
    if (!['play', 'pause', 'seek'].includes(command.kind)) return
    const content =
      command.kind === 'play'
        ? '开始了播放'
        : command.kind === 'pause'
          ? '暂停了视频'
          : `跳转到了 ${formatDuration(playback.lastSeek!.timestamp)}`
    appendMessage(io, room, {
      type: 'system',
      kind: 'playback',
      username: user.username,
      alias: user.alias,
      content,
    })
  })

  socket.on('measure_latency', reply => {
    if (typeof reply === 'function') reply(Date.now())
  })

  socket.on('sync_subtitle', (data, ack) => {
    if (typeof ack !== 'function') return
    const { room, user: owner } = currentMember() ?? {}
    const reply = logRejections('sync_subtitle', room, ack)
    const invalid = () =>
      reply({
        success: false,
        code: 'invalid_media',
        error: '当前影片或字幕无效',
      })
    if (
      !room ||
      !owner ||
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
    io.to(room.id).emit('media_updated', snapshotMedia(room))
    appendMessage(io, room, {
      type: 'system',
      kind: 'subtitle',
      username: owner.username,
      alias: owner.alias,
      content: subtitle ? `房主上传了字幕: ${subtitle.name}` : '房主已移除字幕',
    })
  })

  socket.on('read_subtitle', (data, ack) => {
    if (typeof ack !== 'function') return
    const { room } = currentMember() ?? {}
    const offset = data?.offset
    if (
      !room ||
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
