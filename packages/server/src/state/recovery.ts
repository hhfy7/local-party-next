import type { RoomMedia, SessionSummary } from '@local-party/shared'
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
    recent: room.bannedUsers.filter(b => now - b.bannedAt < 300000),
    media,
    ...(room.stream?.cid && { cid: room.stream.cid }),
    summary: { ...screening(room).summary },
  }
}
export function saveRoom(room: RoomState) {
  if (
    room.writer.checkpoint &&
    roomStore.getRoom(room.id) === room &&
    !screening(room).closing
  )
    return room.writer.checkpoint([capture(room)])
  return undefined
}
