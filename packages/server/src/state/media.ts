import {
  emptyMedia,
  type MediaSource,
  type PlaybackCommand,
  type RoomMedia,
} from '@local-party/shared'
import type { RoomState } from './RoomState'
import { log, logRef } from '../logger'

export function resetMedia(room: RoomState, source: MediaSource | null) {
  const revision = room.media.revision + 1
  if (source?.kind === 'online' || room.media.source?.kind === 'online') {
    for (const user of room.users) {
      delete user.fileName
      delete user.fileHash
      delete user.fileSize
      delete user.videoDuration
      delete user.onlinePlayback
      delete user.followState
    }
  }
  room.media = emptyMedia(revision)
  room.media.source = source
  delete room.stream
  if (source)
    room.media.playback = {
      revision,
      sequence: 0,
      kind: 'restore',
      timestamp: 0,
      rate: 1,
      state: 'paused',
      sampledAt: Date.now(),
    }
  room.playbackAt = performance.now()
  log('media.changed', {
    room: logRef(room),
    revision,
    source:
      source?.kind === 'online' ? source.provider.id : (source?.kind ?? 'none'),
  })
}

export function recordPlayback(room: RoomState, command: PlaybackCommand) {
  if (!room.media.source || command.revision !== room.media.revision)
    return null
  const duration = room.users.find(
    user => user.id === room.hostId,
  )?.videoDuration
  const timestamp =
    typeof duration === 'number'
      ? Math.min(command.timestamp, duration)
      : command.timestamp
  const playback = {
    ...command,
    timestamp,
    sampledAt: Date.now(),
    sequence: (room.media.playback?.sequence ?? 0) + 1,
  }
  room.media = { ...room.media, playback }
  room.playbackAt = performance.now()
  return playback
}

export function snapshotMedia(room: RoomState): RoomMedia {
  const { playback } = room.media
  if (
    !playback ||
    playback.state !== 'playing' ||
    room.playbackAt === undefined
  )
    return room.media
  const duration =
    room.users.find(user => user.id === room.hostId)?.videoDuration ?? Infinity
  const timestamp = Math.min(
    duration,
    playback.timestamp +
      (Math.max(0, performance.now() - room.playbackAt) / 1000) * playback.rate,
  )
  return {
    ...room.media,
    playback: { ...playback, timestamp, sampledAt: Date.now() },
  }
}
