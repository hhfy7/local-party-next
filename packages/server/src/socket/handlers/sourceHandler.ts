import { saveRoom } from '../../state/recovery'
import { publicUser } from '../../state/publicUser'
import { randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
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
  parseIdentification,
  isVersionedSite,
  isDirectSite,
  isGoogleStorageHls,
  versionUnverified,
  decodeFailure,
  loadFailure,
  seekFailure,
  type VideoSiteId,
} from '@local-party/shared/videoLinks'
import { SourceError, sourceFailure } from '../../sources/types'
import { expandShortLink, recommendationSummary } from '../../sources/sharing'
import { identifyVideo } from '../../sources/registry'
import { roomStore } from '../../state/roomStore'
import { loadEpisode } from '../../sources/bilibili'
import { selectEntry, position, type Selection } from '../../sources/series'
import {
  discardCandidate,
  type RoomMember,
  type RoomState,
} from '../../state/RoomState'
import { resetMedia, snapshotMedia, updateDevice } from '../../state/media'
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

function allow(attempts: number[], limit = 12) {
  const now = Date.now()
  while (attempts[0] !== undefined && attempts[0] <= now - 60_000)
    attempts.shift()
  if (attempts.length >= limit) return false
  attempts.push(now)
  return true
}

const CANDIDATE_TTL = 5 * 60_000

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
// Anonymous previews share a server cap even across reconnects. They never
// spend any of the host's identify/select allowance or create candidates.
const previews = new WeakMap<RoomServer, number[]>()

export function registerSourceHandlers(
  io: RoomServer,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  const currentMember = () => roomStore.findConfirmedMember(socket.id)
  // A socket may leave and rejoin the same room before the provider replies.
  function stillJoined(room: RoomState, user: RoomMember) {
    const current = currentMember()
    return current?.room === room && current.user === user
  }
  let request = 0
  let selecting = false
  // A failing provider must not exhaust another provider's selection budget.
  const attempts = new Map<VideoSiteId, number[]>()
  function allowSite(id: VideoSiteId) {
    const recent = attempts.get(id) ?? []
    attempts.set(id, recent)
    return allow(recent)
  }

  const previewAttempts: number[] = []
  let preview = 0
  socket.on('preview_video', async (input, reply) => {
    if (typeof reply !== 'function') return
    if (currentRoom())
      return reply({
        success: false,
        code: 'forbidden',
        error: '仅可在入房前预览',
      })
    const link = parseVideoInput(input)
    if (!link.success) return reply(link)
    const total = previews.get(io) ?? []
    previews.set(io, total)
    if (!allow(previewAttempts, 8) || !allow(total, 36)) return reply(busy)
    const generation = ++preview
    const current = () =>
      generation === preview && !socket.disconnected && !currentRoom()
    const cancelled: Failure = {
      success: false,
      code: 'cancelled',
      error: '预览已取消',
    }
    try {
      const resolved = 'code' in link ? await expandShortLink(null, link) : link
      if (!current()) return reply(cancelled)
      const summary = await recommendationSummary(null, resolved)
      reply(current() ? { success: true, summary } : cancelled)
    } catch (error) {
      reply(current() ? sourceFailure(error) : cancelled)
    }
  })

  socket.on('identify_video', async (input, reply) => {
    if (typeof reply !== 'function') return
    const { room, user: host } = currentMember() ?? {}
    if (!room || !host || room.hostId !== socket.id) return reply(forbidden)
    if (selecting) return reply(busy)
    const generation = ++request
    const revision = room.media.revision
    discardCandidate(host)
    const link = parseIdentification(input)
    if (!link.success) return reply(link)
    if (!allowSite(link.provider.id)) return reply(busy)
    const observation = screening(room).sources.start(
      link.provider.id,
      'identify',
    )
    const current = () =>
      generation === request &&
      stillJoined(room, host) &&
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
      const probes = [...video.parts, ...(video.alternatives ?? [])].flatMap(
        item =>
          item.player === 'native' && item.probeUrl
            ? [{ partId: item.part.id, url: item.probeUrl }]
            : [],
      )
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
          ...(probes.length && { probes }),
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
    duration?: number,
    contentId?: string,
  ): Promise<Reply> {
    if (selecting || !allowSite(provider.id)) return busy
    selecting = true
    const monitor = screening(room)
    let observation: ReturnType<typeof monitor.sources.start> | undefined
    try {
      let target = selection.target
      if ('episode' in target) {
        observation = monitor.sources.start(provider.id, 'identify')
        observation.sent()
        target = await loadEpisode(target.episode)
        if (!current()) {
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
              stream: {
                version: 1,
                url: await selected.resolve(),
                ...(contentId && { contentId }),
              },
            }
          : { player: selected.player }
      if (!current()) {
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
        part: duration
          ? { ...selected.part, durationSeconds: duration }
          : selected.part,
        ...(series && { series: position(series) }),
        ...playback,
      })
      if (rate && room.media.playback) room.media.playback.rate = rate
      monitor.media(
        host,
        true,
        selected.player === 'native' ? { identifyMs, resolveMs } : undefined,
      )
      if (selected.player === 'native')
        room.stream = {
          ...(selected.cid && { cid: selected.cid }),
          resolve: selected.resolve,
          attempts: [],
          ...(series &&
            series.entries[series.index + 1] && { playlist: series.entries }),
        }
      void saveRoom(room)
      io.to(room.id).emit('media_updated', room.media)
      for (const user of room.users)
        io.to(room.id).emit('user_updated', publicUser(user))
      return { success: true }
    } catch (error) {
      if (!current()) {
        observation?.discard()
        return stale
      }
      return observation?.failed(error) ?? stale
    } finally {
      selecting = false
    }
  }

  socket.on('select_video', async (data, reply) => {
    if (typeof reply !== 'function') return
    const { room, user: host } = currentMember() ?? {}
    if (!room || !host || room.hostId !== socket.id) return reply(forbidden)
    const choice = host.candidate
    if (
      !choice ||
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
    const selected = 'selected' in selection.target && selection.target.selected
    const needsProbe =
      selected && selected.player === 'native' && !!selected.probeUrl
    if (
      data.contentId !== undefined &&
      (!isDirectSite(choice.video.provider.id) ||
        typeof data.contentId !== 'string' ||
        !(
          /^[0-9a-f]{64}$/.test(data.contentId) ||
          (choice.video.provider.id === 'hls' &&
            isGoogleStorageHls(choice.video.videoId) &&
            /^gcs-[0-9a-f]{64}$/.test(data.contentId))
        ))
    )
      return reply(stale)
    if (data.probeError !== undefined) {
      if (!needsProbe || !['load', 'seek', 'decode'].includes(data.probeError))
        return reply(stale)
      if (!allowSite(choice.video.provider.id)) return reply(busy)
      const message =
        data.probeError === 'seek'
          ? seekFailure
          : data.probeError === 'decode'
            ? decodeFailure
            : loadFailure
      return reply(
        screening(room)
          .sources.start(choice.video.provider.id, 'resolve')
          .failed(new SourceError('source_unavailable', message)),
      )
    }
    if (
      needsProbe &&
      !(
        typeof data.duration === 'number' &&
        Number.isFinite(data.duration) &&
        data.duration > 0
      )
    )
      return reply({
        success: false,
        code: 'invalid_media',
        error: '请重新检查视频是否可播放',
      })
    const current = () =>
      stillJoined(room, host) &&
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
        needsProbe ? data.duration : undefined,
        data.contentId,
      ),
    )
  })

  socket.on('series_control', async (data, reply) => {
    if (typeof reply !== 'function') return
    const { room, user: host } = currentMember() ?? {}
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
      delete room.stream.playlist
      delete room.stream.failedIndex
      delete source.series.nextTitle
      io.to(room.id).emit('media_updated', snapshotMedia(room))
      return reply({ success: true })
    }
    if (data.action !== 'advance' && data.action !== 'skip') return reply(stale)
    if (playback.state !== 'ended') return reply(stale)
    const failed = room.stream.failedIndex
    if (data.action === 'skip' && failed === undefined) return reply(stale)
    const next = (failed ?? index + 1) + (data.action === 'skip' ? 1 : 0)
    const episode = entries[next]
    if (!episode)
      return reply({
        success: false,
        code: 'part_missing',
        error: '已是最后一集，请重试或停止连播',
      })
    // Stopping, seeking back, leaving and changing films all invalidate an in-flight load.
    const current = () =>
      stillJoined(room, host) &&
      room.hostId === socket.id &&
      room.media.revision === revision &&
      room.media.playback?.sequence === data.sequence &&
      room.stream?.playlist === entries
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
    )
    if (!result.success && result.code !== 'busy' && current() && room.stream) {
      room.stream.failedIndex = next
      return reply({ ...result, failedIndex: next })
    }
    reply(result)
  })

  socket.on('online_ready', data => {
    const { room, user } = currentMember() ?? {}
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
    const { room, user } = currentMember() ?? {}
    const source = room?.media.source
    const session = room?.stream
    if (
      !room ||
      !user ||
      !session ||
      source?.kind !== 'online' ||
      source.player !== 'native' ||
      data?.revision !== room.media.revision ||
      !Number.isSafeInteger(data.version) ||
      data.version < 1 ||
      data.version > source.stream.version
    )
      return reply(stale)
    if (isDirectSite(source.provider.id) && !source.stream.contentId)
      return reply({
        success: false,
        code: 'part_missing',
        error: versionUnverified,
      })
    if (
      !isVersionedSite(source.provider.id) &&
      source.stream.url &&
      data.version < source.stream.version
    )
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
          const stream = {
            ...source.stream,
            version: source.stream.version + 1,
            url,
          }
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
    if (!stillJoined(room, user) || room.media.revision !== revision)
      return reply(stale)
    reply(outcome)
  })
}
