import { randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  Failure,
  ServerToClientEvents,
  StreamAddress,
} from '@local-party/shared'
import { classifySourceError } from '../../admin/sourceQuality'
import { screening } from '../../admin/screening'
import { identifyVideo } from '../../sources/registry'
import { SourceError, type IdentifiedVideo } from '../../sources/types'
import { roomStore } from '../../state/roomStore'
import type { RoomState } from '../../state/RoomState'
import { resetMedia } from '../../state/media'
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

function failure(error: unknown): Failure {
  if (error instanceof SourceError)
    return { success: false, code: error.code, error: error.message }
  return {
    success: false,
    code: 'source_unavailable',
    error: '暂时无法获取视频信息，请稍后重试',
  }
}

function allow(attempts: number[]) {
  const now = Date.now()
  while (attempts.length && attempts[0] <= now - 60_000) attempts.shift()
  if (attempts.length >= 12) return false
  attempts.push(now)
  return true
}

interface Candidate {
  id: string
  room: RoomState
  revision: number
  expires: number
  video: IdentifiedVideo
  identifyMs: number
}

export function registerSourceHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  let candidate: Candidate | undefined
  let request = 0
  let selecting = false
  const attempts: number[] = []

  socket.on('identify_video', async (input, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return reply(forbidden)
    if (selecting || !allow(attempts)) return reply(busy)
    const generation = ++request
    const revision = room.media.revision
    candidate = undefined
    const monitor = screening(room)
    let finish: ReturnType<typeof monitor.startRequest> | undefined
    const current = () =>
      generation === request &&
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === revision
    try {
      const video = await identifyVideo(input, () => {
        finish = monitor.startRequest('identify')
      })
      if (!current()) {
        finish?.()
        return reply(stale)
      }
      candidate = {
        identifyMs: finish?.('ok') ?? 0,
        id: randomUUID(),
        room,
        revision,
        expires: Date.now() + 5 * 60_000,
        video,
      }
      reply({
        success: true,
        candidate: {
          candidateId: candidate.id,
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
    const choice = candidate
    if (
      !choice ||
      choice.room !== room ||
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
    if (selecting || !allow(attempts)) return reply(busy)
    selecting = true
    const monitor = screening(room)
    const finish = monitor.startRequest('resolve')
    const current = () =>
      currentRoom() === room &&
      room.hostId === socket.id &&
      room.media.revision === choice.revision &&
      choice.expires > Date.now() &&
      candidate === choice
    try {
      const url = await selected.resolve()
      const host = room.users.find(user => user.id === socket.id)
      if (!host || !current()) {
        finish()
        return reply(stale)
      }
      const resolveMs = finish('ok') ?? 0
      candidate = undefined
      invalidateTransfers(io, room.id)
      resetMedia(room, {
        kind: 'online',
        provider,
        videoId,
        title,
        part: selected.part,
        stream: { version: 1, url },
      })
      monitor.media(host, true, { identifyMs: choice.identifyMs, resolveMs })
      room.stream = { resolve: selected.resolve, attempts: [] }
      io.to(room.id).emit('media_updated', room.media)
      for (const user of room.users) io.to(room.id).emit('user_updated', user)
      reply({ success: true })
    } catch (error) {
      if (!current()) {
        finish()
        return reply(stale)
      }
      finish(classifySourceError(error))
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
    const previous = user.onlinePlayback
    if (data.duration === null) {
      user.onlinePlayback = { revision: data.revision, status: 'failed' }
      delete user.videoDuration
    } else {
      if (!Number.isFinite(data.duration) || data.duration <= 0) return
      user.onlinePlayback = { revision: data.revision, status: 'ready' }
      user.videoDuration = data.duration
    }
    if (
      previous?.revision !== data.revision ||
      previous.status !== user.onlinePlayback.status
    )
      screening(room).onlineReady(user)
    io.to(room.id).emit('user_updated', user)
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
        const pending = session
          .resolve()
          .then(
            (url): StreamAddress => {
              const stream = { version: data.version + 1, url }
              if (room.media.revision === revision && room.stream === session) {
                source.stream = stream
                finish('ok')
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
