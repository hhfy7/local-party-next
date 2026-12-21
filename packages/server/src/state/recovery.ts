import type { RoomMedia, SessionSummary } from '@local-party/shared'
import { logRef } from '../logger'
import { isExternalSite } from '@local-party/shared/videoLinks'
import { restorePublicVideo } from '../sources/publicVideo'
import { loadEpisode } from '../sources/bilibili'
import { BAN_MS } from './roomAdmission'
import { screening } from '../sessions/screening'
import { snapshotMedia } from './media'
import type { RoomCredential, RoomState } from './RoomState'
import { EMPTY_ROOM_TTL, hostTransferTimers, roomStore } from './roomStore'

export interface RoomSnapshot {
  version: 1
  id: string
  instanceId: string
  name: string
  password?: string
  hostMemberId: string
  // null = online when saved, zero = no reserved host, otherwise UTC deadline.
  hostUntil: number | null
  expires: number
  order: [string, number][]
  credentials: [string, RoomCredential][]
  lost: [string, RoomCredential][]
  bans: string[]
  recent: RoomState['bannedUsers']
  media: RoomMedia
  cid?: number
}

export interface RestoredRoom {
  snapshot: RoomSnapshot
  summary: SessionSummary
}

export function capture(room: RoomState): RoomSnapshot {
  const now = Date.now()
  const protection = hostTransferTimers.get(room.id)
  const media = { ...snapshotMedia(room), subtitle: null }
  if (media.source?.kind === 'online') {
    media.source = { ...media.source }
    delete media.source.series
    if (media.source.player === 'native')
      media.source.stream = { version: media.source.stream.version, url: '' }
  }
  const credentials = new Map(room.resumeTokens)
  const lost = new Map(room.interruptedReceipts)
  // A browser can persist a new token just before its final receipt is lost.
  for (const [id, previous] of room.pendingCredentials ?? []) {
    const next = credentials.get(id)
    if (next) lost.set(id, next)
    if (previous) credentials.set(id, previous)
    else credentials.delete(id)
  }
  return {
    version: 1,
    id: room.id,
    instanceId: room.instanceId,
    name: room.name,
    ...(room.password && { password: room.password }),
    hostMemberId: room.hostMemberId,
    hostUntil: protection
      ? now + Math.max(0, Math.round(protection.deadline - performance.now()))
      : room.hostId
        ? null
        : 0,
    expires: room.emptyUntil ?? now + EMPTY_ROOM_TTL,
    order: [...(room.memberOrder ?? [])],
    credentials: [...credentials],
    lost: [...lost],
    bans: [...room.bannedClients],
    recent: room.bannedUsers.filter(b => now - b.bannedAt < BAN_MS),
    media,
    ...(room.stream?.cid && { cid: room.stream.cid }),
  }
}

// Empty rooms have a fixed expiry. Only skip writes after the corresponding
// snapshot has committed, so a failed last departure is retried on the next tick.
const savedEmptyUntil = new WeakMap<RoomState, number>()

async function persist(writer: RoomState['writer'], rooms: RoomState[]) {
  if (!rooms.length) return true
  const empty = new Map<RoomState, number>()
  for (const room of rooms) {
    if (room.emptyUntil !== undefined) empty.set(room, room.emptyUntil)
  }
  if (!(await writer.checkpoint(rooms.map(capture)))) return false
  for (const [room, until] of empty) {
    if (room.emptyUntil === until) savedEmptyUntil.set(room, until)
  }
  return true
}

export function saveRoom(room: RoomState) {
  if (roomStore.getRoom(room.id) !== room || screening(room).closing)
    return Promise.resolve(false)
  savedEmptyUntil.delete(room)
  return persist(room.writer, [room])
}

export function checkpointRooms(writer: RoomState['writer']) {
  const rooms = Object.values(roomStore.getAllRooms()).filter(
    room =>
      room.writer === writer &&
      !screening(room).closing &&
      (room.emptyUntil === undefined ||
        savedEmptyUntil.get(room) !== room.emptyUntil),
  )
  return persist(writer, rooms)
}

export function restoreRoom(
  { snapshot: saved, summary }: RestoredRoom,
  writer: RoomState['writer'],
) {
  const { media, cid } = saved
  if (media.playback) {
    media.playback = {
      ...media.playback,
      sequence: media.playback.sequence + 1,
      sampledAt: Date.now(),
      kind: 'restore',
      state: media.playback.state === 'ended' ? 'ended' : 'paused',
    }
  }
  const room = roomStore.createRoom({
    writer,
    id: saved.id,
    instanceId: saved.instanceId,
    name: saved.name,
    ...(saved.password && { password: saved.password }),
    users: [],
    hostId: '',
    hostMemberId: saved.hostMemberId,
    messages: [],
    media,
    bannedClients: new Set(saved.bans),
    bannedUsers: saved.recent,
    resumeTokens: new Map(saved.credentials),
    interruptedReceipts: new Map(saved.lost),
    emptyUntil: saved.expires,
  })
  room.memberOrder = new Map(saved.order)
  logRef(room, summary.roomLogRef)
  Object.assign(screening(room).summary, summary)
  const source = media.source
  if (
    source?.kind === 'online' &&
    source.player === 'native' &&
    source.provider.id === 'bilibili' &&
    cid
  ) {
    // Fetch lazily on the first renewal. Starting the server must never
    // depend on a third-party API or a saved, expiring CDN URL.
    room.stream = {
      cid,
      attempts: [],
      resolve: async () => {
        const { selected } = await loadEpisode({
          videoId: source.videoId,
          part: source.part,
          title: source.title,
          cid,
        })
        return selected.resolve()
      },
    }
  }
  if (
    source?.kind === 'online' &&
    source.player === 'native' &&
    isExternalSite(source.provider.id)
  )
    room.stream = {
      attempts: [],
      resolve: () =>
        restorePublicVideo({
          provider: source.provider,
          videoId: source.videoId,
          partId: source.part.id,
        }),
    }
  return room
}
