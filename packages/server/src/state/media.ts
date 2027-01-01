import {
  emptyMedia,
  PLAYBACK_SAMPLE_WINDOW_MS,
  type MediaSource,
  type FileMatch,
  type PlaybackCommand,
  type RoomMedia,
} from '@local-party/shared'
import { discardCandidate, type RoomState, type RoomMember } from './RoomState'
import { log, roomFields } from '../logger'

export function resetMedia(room: RoomState, source: MediaSource | null) {
  const revision = room.media.revision + 1
  for (const user of room.users) {
    discardCandidate(user)
    delete user.subtitleUpload
    delete user.matchedRevision
    delete user.videoDuration
    delete user.playbackStatus
    delete user.followState
    delete user.followDetail
    if (source?.kind === 'online') {
      user.matchedRevision = revision
      user.playbackStatus = 'loading'
    }
  }
  room.media = emptyMedia(revision)
  room.media.source = source
  delete room.stream
  delete room.subtitleBytes
  if (source)
    room.media.playback = {
      revision,
      sequence: 0,
      lastSeek: null,
      kind: 'restore',
      timestamp: 0,
      rate: 1,
      state: 'paused',
      sampledAt: Date.now(),
    }
  room.playbackAt = performance.now()
  log('media.changed', {
    ...roomFields(
      room,
      room.users.find(u => u.id === room.hostId),
    ),
    revision,
    source:
      source?.kind === 'online' ? source.provider.id : (source?.kind ?? 'none'),
  })
}

// A decoder error does not change the file match or the member's intent.
// Only a failed host stops the shared clock.
export function updateDevice(
  room: RoomState,
  user: RoomMember,
  report: FileMatch,
) {
  if (report.matched) {
    user.matchedRevision = report.revision
    user.playbackStatus = report.status
  } else {
    delete user.matchedRevision
    delete user.playbackStatus
  }
  // Project the last playable position while the host's duration still
  // bounds the clock. A failed decoder no longer reports a duration.
  const current =
    room.hostId === user.id && user.playbackStatus === 'failed'
      ? releaseHold(snapshotMedia(room)).playback
      : null
  if (report.matched && report.status === 'ready')
    user.videoDuration = report.duration
  else delete user.videoDuration
  if (current?.state !== 'playing') return null
  return recordPlayback(room, { ...current, state: 'waiting', kind: 'waiting' })
}

export function recordPlayback(room: RoomState, command: PlaybackCommand) {
  const previous = room.media.playback
  if (!previous || command.revision !== room.media.revision) return null
  const { revision, kind, state, capturedAt, rate } = command
  const { sequence } = previous
  if (
    (kind === 'heartbeat' || command.afterSequence !== undefined) &&
    command.afterSequence !== sequence
  )
    return null
  const host = room.users.find(user => user.id === room.hostId)
  if (host?.playbackStatus === 'failed' && state === 'playing') return null
  const duration = host?.videoDuration ?? Infinity
  const sampledAt = Date.now()
  const elapsed =
    state === 'playing' &&
    Number.isFinite(capturedAt) &&
    capturedAt !== undefined
      ? sampledAt - capturedAt
      : 0
  // Never stamp an old steady observation with a new sequence and time.
  // Transitions (including the first heartbeat after waiting) still carry intent.
  if (
    room.media.source?.kind === 'online' &&
    room.media.source.player === 'native' &&
    kind === 'heartbeat' &&
    previous.state === 'playing' &&
    state === 'playing' &&
    rate === previous.rate &&
    (elapsed > PLAYBACK_SAMPLE_WINDOW_MS || elapsed < -100)
  )
    return null
  const advance =
    elapsed > 0 && elapsed <= PLAYBACK_SAMPLE_WINDOW_MS
      ? (rate * elapsed) / 1000
      : 0
  const playback = {
    revision,
    kind,
    state,
    rate,
    ...(command.baseRate !== undefined && { baseRate: command.baseRate }),
    timestamp: Math.min(command.timestamp + advance, duration),
    sampledAt,
    sequence: sequence + 1,
    lastSeek:
      kind === 'seek'
        ? {
            sequence: sequence + 1,
            timestamp: Math.min(command.timestamp, duration),
          }
        : previous.lastSeek,
  }
  room.media = { ...room.media, playback }
  room.playbackAt = performance.now()
  return playback
}

// First project elapsed time at the effective rate. Only the active host's
// session may keep a finger down, never a successor or a restored room.
export function releaseHold(media: RoomMedia): RoomMedia {
  if (media.playback?.baseRate === undefined) return media
  const { baseRate, ...playback } = media.playback
  return { ...media, playback: { ...playback, rate: baseRate } }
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
