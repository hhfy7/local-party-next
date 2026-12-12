import { publicUser } from '../../state/publicUser'
import { randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  Failure,
  ServerToClientEvents,
  StreamAddress,
} from '@local-party/shared'
import { classifySourceError } from '../../sessions/sourceQuality'
import { screening } from '../../sessions/screening'
import {
  parseVideoLink,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import { identifyVideo } from '../../sources/registry'
import { SourceError } from '../../sources/types'
import { roomStore } from '../../state/roomStore'
import { discardCandidate, type RoomState } from '../../state/RoomState'
import { resetMedia, updateDevice } from '../../state/media'
import { invalidateTransfers } from '../../state/transferState'
import { log, logRef, memberNumber } from '../../logger'

const stale: Failure = {
  success: false,
  code: 'invalid_media',
  error: '影片或选片信息已失效，请重新识别',
}
const forbidden: Failure = {
  success: false,
  code: 'forbidden',
  error: '只有当前房主可以选片',
}
const busy: Failure = {
  success: false,
  code: 'busy',
  error: '操作频繁，请稍后重试',
}

function failure(error: unknown): Failure {
  if (error instanceof SourceError)
    return { success: false, code: error.code, error: error.message }
  return {
    success: false,
    code: 'source_unavailable',
    error: '暂时无法获取视频信息，请稍后重试',
  }
}

// Log the provider call once, even when several devices await the same renewal.
async function requestSource<T>(
  room: RoomState,
  source: string,
  action: 'identify_video' | 'select_video' | 'refresh_stream',
  request: () => Promise<T>,
) {
  const revision = room.media.revision
  const start = performance.now()
  try {
    return await request()
  } catch (error) {
    log('source.failed', {
      room: logRef(room),
      revision,
      source,
      action,
      durationMs: Math.round(performance.now() - start),
      code: failure(error).code,
      ...(error instanceof SourceError
        ? error.diagnostic
        : {
            reason:
              error instanceof Error && error.name === 'TimeoutError'
                ? 'timeout'
                : 'unexpected',
          }),
    })
    throw error
  }
}

function allow(attempts: number[]) {
  const now = Date.now()
  while (attempts.length && attempts[0] <= now - 60_000) attempts.shift()
  if (attempts.length >= 12) return false
  attempts.push(now)
  return true
}

const CANDIDATE_TTL = 5 * 60_000

export function registerSourceHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  let request = 0
  let selecting = false
  // A failing provider must not exhaust another provider's selection budget.
  const attempts = new Map<VideoSiteId, number[]>()
  function allowSite(id: VideoSiteId) {
    const recent = attempts.get(id) ?? []
    attempts.set(id, recent)
    return allow(recent)
  }

  socket.on('identify_video', async (input, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return reply(forbidden)
    if (selecting) return reply(busy)
    const host = room.users.find(user => user.id === socket.id)
    if (!host) return reply(forbidden)
    const generation = ++request
    const revision = room.media.revision
    discardCandidate(host)
    const link = parseVideoLink(input)
    if (!link.success) return reply(link)
    if (!allowSite(link.provider.id)) return reply(busy)
    const monitor = screening(room)
    let finish: ReturnType<typeof monitor.startRequest> | undefined
    const current = () =>
      generation === request &&
      room.users.includes(host) &&
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === revision
    try {
      const video = await requestSource(
        room,
        link.provider.id,
        'identify_video',
        () =>
          identifyVideo(link, () => {
            finish = monitor.startRequest('identify')
          }),
      )
      if (!current()) {
        finish?.()
        return reply(stale)
      }
      host.candidate = {
        identifyMs: finish?.('ok') ?? 0,
        id: randomUUID(),
        revision,
        expires: Date.now() + CANDIDATE_TTL,
        timer: setTimeout(() => discardCandidate(host), CANDIDATE_TTL).unref(),
        video,
      }
      reply({
        success: true,
        candidate: {
          candidateId: host.candidate.id,
          coverUrl: video.coverUrl,
          provider: video.provider,
          title: video.title,
          partLabel: video.partLabel,
          selectedPartId: video.selectedPartId,
          parts: video.parts.map(item => item.part),
        },
      })
    } catch (error) {
      if (!current()) {
        finish?.()
        return reply(stale)
      }
      finish?.(classifySourceError(error))
      reply(failure(error))
    }
  })

  socket.on('select_video', async (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return reply(forbidden)
    const host = room.users.find(user => user.id === socket.id)
    const choice = host?.candidate
    if (
      !choice ||
      !host ||
      choice.id !== data?.candidateId ||
      choice.expires <= Date.now() ||
      choice.revision !== data.revision ||
      choice.revision !== room.media.revision
    )
      return reply(stale)
    const { provider, title, videoId, parts } = choice.video
    const selected = parts.find(item => item.part.id === data.partId)
    if (!selected)
      return reply({
        success: false,
        code: 'part_missing',
        error: '请重新选择分集',
      })
    if (selecting || !allowSite(provider.id)) return reply(busy)
    selecting = true
    const monitor = screening(room)
    const finish =
      selected.player === 'native' ? monitor.startRequest('resolve') : undefined
    const current = () =>
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === choice.revision &&
      choice.expires > Date.now() &&
      host.candidate === choice
    try {
      const playback =
        selected.player === 'native'
          ? {
              player: selected.player,
              stream: {
                version: 1,
                url: await requestSource(
                  room,
                  provider.id,
                  'select_video',
                  selected.resolve,
                ),
              },
            }
          : { player: selected.player }
      if (!current()) {
        finish?.()
        return reply(stale)
      }
      const resolveMs = finish?.('ok') ?? 0
      discardCandidate(host)
      invalidateTransfers(io, room.id)
      resetMedia(room, {
        kind: 'online',
        provider,
        videoId,
        title,
        part: selected.part,
        ...playback,
      })
      monitor.media(
        host,
        true,
        selected.player === 'native'
          ? { identifyMs: choice.identifyMs, resolveMs }
          : undefined,
      )
      if (selected.player === 'native')
        room.stream = { resolve: selected.resolve, attempts: [] }
      io.to(room.id).emit('media_updated', room.media)
      for (const user of room.users)
        io.to(room.id).emit('user_updated', publicUser(user))
      reply({ success: true })
    } catch (error) {
      if (!current()) {
        finish?.()
        return reply(stale)
      }
      finish?.(classifySourceError(error))
      reply(failure(error))
    } finally {
      selecting = false
    }
  })

  socket.on('online_ready', data => {
    const room = currentRoom()
    const user = room?.users.find(u => u.id === socket.id)
    if (
      !room ||
      !user ||
      room.media.source?.kind !== 'online' ||
      data?.revision !== room.media.revision
    )
      return
    const { revision, duration } = data
    if (duration !== null && (!Number.isFinite(duration) || duration <= 0))
      return
    const previous = user.playbackStatus
    if (duration === null && user.playbackStatus !== 'failed')
      log('media.playback_failed', {
        room: logRef(room),
        member: memberNumber(room, user.clientId),
        source: room.media.source.provider.id,
        revision,
      })
    const frozen = updateDevice(
      room,
      user,
      duration === null
        ? { matched: true, revision, status: 'failed' }
        : { matched: true, revision, status: 'ready', duration },
    )
    if (previous !== user.playbackStatus) screening(room).onlineReady(user)
    if (frozen) io.to(room.id).emit('playback_updated', frozen)
    io.to(room.id).emit('user_updated', publicUser(user))
  })

  socket.on('refresh_stream', async (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const source = room?.media.source
    const session = room?.stream
    if (
      !room ||
      !session ||
      source?.kind !== 'online' ||
      source.player !== 'native' ||
      data?.revision !== room.media.revision ||
      !Number.isSafeInteger(data.version) ||
      data.version < 1 ||
      data.version > source.stream.version
    )
      return reply(stale)
    if (data.version < source.stream.version)
      return reply({ success: true, stream: source.stream })
    const revision = room.media.revision
    try {
      if (!session.pending) {
        if (!allow(session.attempts)) return reply(busy)
        // Count the shared upstream request once, never the individual waiters.
        const finish = screening(room).startRequest('refresh')
        const pending = requestSource(
          room,
          source.provider.id,
          'refresh_stream',
          session.resolve,
        )
          .then(
            (url): StreamAddress => {
              const stream = { version: data.version + 1, url }
              if (room.media.revision === revision && room.stream === session) {
                source.stream = stream
                finish('ok')
                log('source.refreshed', {
                  room: logRef(room),
                  source: source.provider.id,
                  revision,
                  version: stream.version,
                })
              }
              return stream
            },
            error => {
              if (room.media.revision === revision && room.stream === session)
                finish(classifySourceError(error))
              throw error
            },
          )
          .finally(() => {
            if (session.pending === pending) delete session.pending
          })
        session.pending = pending
      }
      const stream = await session.pending
      if (currentRoom() !== room || room.media.revision !== revision)
        return reply(stale)
      reply({ success: true, stream })
    } catch (error) {
      reply(failure(error))
    }
  })
}
