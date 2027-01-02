import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  CloseRecord,
  ServerToClientEvents,
} from '@local-party/shared'
import { screening } from '../sessions/screening'
import type { RoomState } from './RoomState'
import type { Journal } from '../storage/journal'
import { reserveHost } from './roomMembership'
import { checkpointRooms, restoreRoom } from './recovery'
import { settleCreations } from './roomAdmission'
import { roomStore } from './roomStore'
import { invalidateTransfers, interruptTransfers } from './transferState'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
const all = () => Object.values(roomStore.getAllRooms())

export function tick() {
  const now = Date.now()
  for (const room of all()) screening(room).tick(now)
}

export function endRoom(io: RoomServer, room: RoomState, record: CloseRecord) {
  const session = screening(room)
  session.beginClose()
  invalidateTransfers(io, room.id, 'admin_close')
  io.to(room.id).emit('room_closed', session.id, record.tasks > 0)
  io.in(room.id).socketsLeave(room.id)
  roomStore.deleteRoom(room.id)
  return session.end('admin', record)
}

export async function shutdownRooms(io: RoomServer, journal: Journal) {
  roomStore.setDraining(true)
  // Snapshot before detaching. Disconnections must not end suspended sessions.
  const saved = checkpointRooms(journal)
  for (const room of all()) {
    if (room.writer !== journal) continue
    interruptTransfers(room.id)
    screening(room).beginClose()
    io.in(room.id).socketsLeave(room.id)
    roomStore.deleteRoom(room.id)
  }
  const [ok] = await Promise.all([saved, settleCreations()])
  if (!ok) throw Error('无法保存房间进度')
}

export function restoreRooms(io: RoomServer, journal: Journal) {
  for (const entry of journal.restored.splice(0)) {
    const room = restoreRoom(entry, journal)
    const saved = entry.snapshot
    const remaining = Math.min(
      saved.expires - Date.now(),
      saved.hostUntil === null
        ? journal.settings.hostRecoverySeconds * 1000
        : saved.hostUntil - Date.now(),
    )
    if (remaining > 0) reserveHost(io, room, remaining)
    else roomStore.scheduleCleanup(room.id)
  }
}
