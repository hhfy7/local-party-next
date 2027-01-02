import type { RoomMedia, SessionSummary } from '@local-party/shared'
import { loadEpisode } from '../sources/bilibili'
import { defaultSettings } from '@local-party/shared/admin'
import { screening } from '../sessions/screening'
import { releaseHold, snapshotMedia } from './media'
import type { RoomCredential, RoomState } from './RoomState'
import { roomExpiry, hostTransferTimers, roomStore } from './roomStore'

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
  recent: Array<{
    ip: string
    username: string
    clientId?: string
    bannedAt: number
    ipUntil?: number
    nameUntil?: number
  }>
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
  const media = { ...releaseHold(snapshotMedia(room)), subtitle: null }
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
    expires: room.emptyUntil ?? roomExpiry(room, now),
    order: [...(room.memberOrder ?? [])],
    credentials: [...credentials],
    lost: [...lost],
    bans: [...room.bannedClients],
    recent: room.bannedUsers.filter(b => b.ipUntil > now || b.nameUntil > now),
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
  const rooms = roomStore
    .getAllRooms()
    .filter(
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
    // Previous snapshots stored only the removal time. Keep their original deadlines.
    bannedUsers: saved.recent.map(b => ({
      ...b,
      ipUntil: b.ipUntil ?? b.bannedAt + defaultSettings.banIpMinutes * 60_000,
      nameUntil:
        b.nameUntil ?? b.bannedAt + defaultSettings.banNameMinutes * 60_000,
    })),
    resumeTokens: new Map(saved.credentials),
    interruptedReceipts: new Map(saved.lost),
    emptyUntil: saved.expires,
  })
  room.memberOrder = new Map(saved.order)
  Object.assign(screening(room).summary, summary)
  const source = media.source
  if (source?.kind === 'online' && source.player === 'native' && cid) {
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
  return room
}
