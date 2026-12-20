import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  CloseRecord,
  ServerToClientEvents,
} from '@local-party/shared'
import { screening } from '../sessions/screening'
import type { RoomState } from './RoomState'
import type { Journal } from '../storage/journal'
import { logRef } from '../logger'
import { loadEpisode } from '../sources/bilibili'
import { reserveHost, HOST_RECOVERY_MS } from './roomMembership'
import { capture } from './recovery'
import { settleCreations } from './roomAdmission'
import { roomStore } from './roomStore'
import { invalidateTransfers, interruptTransfers } from './transferState'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
const all = () => Object.values(roomStore.getAllRooms())

export function tick() {
  const now = Date.now()
  for (const room of all()) screening(room).tick(now)
}

export function endRoom(io: RoomServer, room: RoomState, record?: CloseRecord) {
  const session = screening(room)
  session.beginClose()
  roomStore.cancelCleanup(room.id)
  roomStore.cancelHostProtection(room.id)
  if (record) {
    invalidateTransfers(io, room.id, 'admin_close')
    io.to(room.id).emit('room_closed', session.id, record.tasks > 0)
  } else {
    // Shutdown interrupts unfinished transfers, it is not a user cancellation.
    interruptTransfers(room.id)
  }
  io.in(room.id).socketsLeave(room.id)
  roomStore.deleteRoom(room.id)
  return session.end(record ? 'admin' : 'interrupted', record)
}

export function checkpointRooms(journal: Journal) {
  return journal.checkpoint(
    all()
      .filter(room => room.writer === journal && !screening(room).closing)
      .map(capture),
  )
}

export async function shutdownRooms(io: RoomServer, journal?: Journal) {
  roomStore.setDraining(true)
  // Capture and detach synchronously. No later disconnect or asynchronous
  // selection can overwrite the final position or end a suspended session.
  const saved = journal && checkpointRooms(journal)
  const closing = all().map(room => {
    if (!journal || room.writer !== journal) return endRoom(io, room)
    interruptTransfers(room.id)
    screening(room).beginClose()
    io.in(room.id).socketsLeave(room.id)
    roomStore.deleteRoom(room.id)
    return undefined
  })
  await Promise.all([settleCreations(), ...closing])
  if (saved && !(await saved)) throw Error('无法保存房间进度')
}

export function restoreRooms(io: RoomServer, journal: Journal) {
  for (const saved of journal.restored.splice(0)) {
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
      writer: journal,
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
    logRef(room, saved.summary.roomLogRef)
    Object.assign(screening(room).summary, saved.summary)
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
    const remaining = Math.min(
      saved.expires - Date.now(),
      saved.hostUntil === null
        ? HOST_RECOVERY_MS
        : saved.hostUntil - Date.now(),
    )
    if (remaining > 0) reserveHost(io, room, remaining)
    else roomStore.scheduleCleanup(room.id)
  }
}
