import { publicUser } from '../../state/publicUser'
import { randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import { seriesCountdown } from '@local-party/shared'
import type {
  ClientToServerEvents,
  Failure,
  Reply,
  VideoCandidate,
  ServerToClientEvents,
} from '@local-party/shared'
import { screening } from '../../sessions/screening'
import {
  parseVideoInput,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import { expandShortLink } from '../../sources/sharing'
import { identifyVideo } from '../../sources/registry'
import { roomStore } from '../../state/roomStore'
import { loadEpisode } from '../../sources/bilibili'
import { selectEntry, position, type Selection } from '../../sources/series'
import {
  discardCandidate,
  discardReturn,
  type RoomMember,
  type RoomState,
} from '../../state/RoomState'
import {
  resetMedia,
  recordPlayback,
  snapshotMedia,
  updateDevice,
} from '../../state/media'
import { invalidateTransfers } from '../../state/transferState'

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

function allow(attempts: number[]) {
  const now = Date.now()
  while (attempts[0] !== undefined && attempts[0] <= now - 60_000)
    attempts.shift()
  if (attempts.length >= 12) return false
  attempts.push(now)
  return true
}

const RETURN_TTL = 60_000
type ManualSwitch = {
  requestId: number
  pausedAt?: number
  returnAt?: number
}

const CANDIDATE_TTL = 5 * 60_000

export function registerSourceHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  let request = 0
  let selecting: { current: () => boolean; manual?: ManualSwitch } | undefined
  let lastManualId = 0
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
    if (selecting?.current()) return reply(busy)
    const host = room.users.find(user => user.id === socket.id)
    if (!host) return reply(forbidden)
    const generation = ++request
    const revision = room.media.revision
    discardCandidate(host)
    const link = parseVideoInput(input)
    if (!link.success) return reply(link)
    if (!allowSite(link.provider.id)) return reply(busy)
    const observation = screening(room).sources.start(
      link.provider.id,
      'identify',
    )
    const current = () =>
      generation === request &&
      room.users.includes(host) &&
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === revision
    try {
      const resolved = 'code' in link ? await expandShortLink(room, link) : link
      if (!current()) return reply(stale)
      const video = await identifyVideo(resolved, observation.sent)
      if (!current()) {
        observation.discard()
        return reply(stale)
      }
      host.candidate = {
        identifyMs: observation.success(),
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
          videoId: video.videoId,
          ...(video.collection && { collection: video.collection }),
          ...(video.coverUrl && { coverUrl: video.coverUrl }),
          provider: video.provider,
          title: video.title,
          partLabel: video.partLabel,
          selectedPartId: video.selectedPartId,
          parts: video.parts.map(item => item.part),
        },
      })
    } catch (error) {
      if (!current()) {
        observation.discard()
        return reply(stale)
      }
      reply(observation.failed(error))
    }
  })

  // A series and a manual choice use the same atomic publication path.
  async function publish(
    room: RoomState,
    host: RoomMember,
    provider: VideoCandidate['provider'],
    selection: Selection,
    identifyMs: number,
    current: () => boolean,
    manual?: ManualSwitch,
  ): Promise<Reply> {
    if (selecting?.current() || !allowSite(provider.id)) return busy
    const operation = { current, ...(manual && { manual }) }
    selecting = operation
    // Cancelled lookups can finish after a retry. Only their owner may commit
    // or release the slot.
    const active = () => selecting === operation && current()
    const monitor = screening(room)
    let observation: ReturnType<typeof monitor.sources.start> | undefined
    try {
      let target = selection.target
      if ('episode' in target) {
        observation = monitor.sources.start(provider.id, 'identify')
        observation.sent()
        target = await loadEpisode(target.episode)
        if (!active()) {
          observation.discard()
          return stale
        }
        identifyMs = observation.success()
        observation = undefined
      }
      const { video, selected } = target
      if (selected.player === 'native')
        observation = monitor.sources.start(provider.id, 'resolve')
      const playback =
        selected.player === 'native'
          ? {
              player: selected.player,
              stream: { version: 1, url: await selected.resolve() },
            }
          : { player: selected.player }
      if (!active()) {
        observation?.discard()
        return stale
      }
      const resolveMs = observation?.success() ?? 0
      const { series } = selection
      const rate =
        series && series.startRevision <= room.media.revision
          ? room.media.playback?.rate
          : undefined
      invalidateTransfers(io, room.id)
      resetMedia(room, {
        kind: 'online',
        provider,
        videoId: video.videoId,
        title: video.title,
        part: selected.part,
        ...(series && { series: position(series) }),
        ...playback,
      })
      if (rate && room.media.playback) room.media.playback.rate = rate
      // A nonzero restore sequence explicitly requests a paused first frame.
      if (manual?.pausedAt !== undefined && room.media.playback)
        recordPlayback(room, {
          ...room.media.playback,
          timestamp: manual.pausedAt,
        })
      monitor.media(
        host,
        true,
        selected.player === 'native' ? { identifyMs, resolveMs } : undefined,
      )
      if (selected.player === 'native')
        room.stream = {
          resolve: selected.resolve,
          attempts: [],
          ...(series &&
            series.entries[series.index + 1] && { playlist: series.entries }),
        }
      if (series && room.stream && manual?.returnAt !== undefined) {
        const source = room.media.source
        if (source?.kind === 'online' && source.series)
          source.series.canReturn = true
        room.stream.playlist = series.entries
        const session = room.stream
        session.previous = {
          socketId: socket.id,
          timestamp: manual.returnAt,
          expires: Date.now() + RETURN_TTL,
          timer: setTimeout(() => {
            if (room.stream !== session || roomStore.getRoom(room.id) !== room)
              return
            discardReturn(room)
            io.to(room.id).emit('media_updated', snapshotMedia(room))
          }, RETURN_TTL).unref(),
        }
      }
      io.to(room.id).emit('media_updated', room.media)
      for (const user of room.users)
        io.to(room.id).emit('user_updated', publicUser(user))
      return { success: true }
    } catch (error) {
      if (!active()) {
        observation?.discard()
        return stale
      }
      return observation?.failed(error) ?? stale
    } finally {
      if (selecting === operation) selecting = undefined
    }
  }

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
    const selection = selectEntry(choice.video, data)
    if (!selection)
      return reply({
        success: false,
        code: 'part_missing',
        error: '请重新选择分集',
      })
    const current = () =>
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === choice.revision &&
      choice.expires > Date.now() &&
      host.candidate === choice
    reply(
      await publish(
        room,
        host,
        choice.video.provider,
        selection,
        choice.identifyMs,
        current,
      ),
    )
  })

  socket.on('series_control', async (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const host = room?.users.find(user => user.id === socket.id)
    if (!room || !host || room.hostId !== socket.id) return reply(forbidden)
    const { source, revision, playback } = room.media
    const entries = room.stream?.playlist
    if (
      !entries ||
      !room.stream ||
      source?.kind !== 'online' ||
      !source.series ||
      revision !== data?.revision ||
      !playback
    )
      return reply(stale)
    // A heartbeat needs the last acknowledged sequence, so only one can be in flight.
    const stopDuringHeartbeat =
      data.action === 'stop' &&
      playback.kind === 'heartbeat' &&
      data.sequence === playback.sequence - 1
    if (playback.sequence !== data.sequence && !stopDuringHeartbeat)
      return reply(stale)
    const { index, startRevision } = source.series
    if (data.action === 'stop') {
      discardReturn(room)
      delete room.stream.playlist
      delete room.stream.failedIndex
      delete source.series.nextTitle
      io.to(room.id).emit('media_updated', snapshotMedia(room))
      return reply({ success: true })
    }
    if (data.action === 'cancel') {
      if (
        !selecting?.manual ||
        selecting.manual.requestId !== data.requestId ||
        !selecting.current()
      )
        return reply(stale)
      selecting = undefined
      return reply({ success: true })
    }
    let next: number
    let manual: ManualSwitch | undefined
    const previous = room.stream.previous
    const validManual = () => {
      if (data.action === 'back')
        return (
          !!previous &&
          previous === room.stream?.previous &&
          previous.socketId === socket.id &&
          previous.expires > Date.now()
        )
      if (data.action === 'early')
        return (
          host.videoDuration !== undefined &&
          seriesCountdown(
            host.videoDuration,
            playback.timestamp,
            playback.rate,
          ) > 0
        )
      return true
    }
    if (data.action === 'early' || data.action === 'back') {
      next = index + (data.action === 'early' ? 1 : -1)
      if (
        playback.state !== 'paused' ||
        !validManual() ||
        data.target !== next ||
        !Number.isSafeInteger(data.requestId) ||
        data.requestId <= lastManualId
      )
        return reply(stale)
      if (data.action === 'early') {
        if (typeof data.resume !== 'boolean') return reply(stale)
        manual = {
          requestId: data.requestId,
          returnAt: playback.timestamp,
          ...(!data.resume && { pausedAt: 0 }),
        }
      } else {
        if (!previous) return reply(stale)
        manual = { requestId: data.requestId, pausedAt: previous.timestamp }
      }
      lastManualId = data.requestId
    } else {
      if (data.action !== 'advance' && data.action !== 'skip')
        return reply(stale)
      if (playback.state !== 'ended') return reply(stale)
      const failed = room.stream.failedIndex
      if (data.action === 'skip' && failed === undefined) return reply(stale)
      next = (failed ?? index + 1) + (data.action === 'skip' ? 1 : 0)
    }
    const episode = entries[next]
    if (!episode)
      return reply({
        success: false,
        code: 'part_missing',
        error: '已是最后一集，请重试或停止连播',
      })
    // Stopping, seeking back, leaving and changing films all invalidate an in-flight load.
    const current = () =>
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === revision &&
      room.media.playback?.sequence === data.sequence &&
      room.stream?.playlist === entries &&
      room.users.includes(host) &&
      validManual()
    const result = await publish(
      room,
      host,
      source.provider,
      {
        target: { episode },
        series: { entries, index: next, startRevision },
      },
      0,
      current,
      manual,
    )
    if (
      !manual &&
      !result.success &&
      result.code !== 'busy' &&
      current() &&
      room.stream
    ) {
      room.stream.failedIndex = next
      return reply({ ...result, failedIndex: next })
    }
    reply(result)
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
    const frozen = updateDevice(
      room,
      user,
      duration === null
        ? { matched: true, revision, status: 'failed' }
        : { matched: true, revision, status: 'ready', duration },
    )
    if (previous !== user.playbackStatus)
      screening(room).playback.onlineReady(user)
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
    if (!session.pending) {
      if (!allow(session.attempts)) return reply(busy)
      const observation = screening(room).sources.start(
        source.provider.id,
        'refresh',
      )
      const current = () =>
        roomStore.getRoom(room.id) === room &&
        room.media.revision === revision &&
        room.stream === session
      const resolve = async () => {
        try {
          const url = await session.resolve()
          if (!current()) return stale
          const stream = { version: data.version + 1, url }
          source.stream = stream
          observation.success(stream.version)
          return { success: true as const, stream }
        } catch (error) {
          return current() ? observation.failed(error) : stale
        }
      }
      // Both success and failure are decided once for all waiters.
      const pending = resolve().finally(() => {
        if (session.pending === pending) delete session.pending
      })
      session.pending = pending
    }
    const outcome = await session.pending
    if (currentRoom() !== room || room.media.revision !== revision)
      return reply(stale)
    reply(outcome)
  })
}
