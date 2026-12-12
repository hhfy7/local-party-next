import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  CloseRecord,
  ServerToClientEvents,
} from '@local-party/shared'
import { screening } from '../sessions/screening'
import type { RoomState } from './RoomState'
import { settleCreations } from './roomAdmission'
import { roomStore } from './roomStore'
import { invalidateTransfers, activeTransfers } from './transferState'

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
    for (const [id, t] of activeTransfers)
      if (t.roomId === room.id) {
        clearTimeout(t.invitationTimer)
        activeTransfers.delete(id)
      }
  }
  io.in(room.id).socketsLeave(room.id)
  roomStore.deleteRoom(room.id)
  return session.end(record ? 'admin' : 'interrupted', record)
}

export async function shutdownRooms(io: RoomServer) {
  roomStore.setDraining(true)
  await Promise.all([
    settleCreations(),
    ...all().map(room => endRoom(io, room)),
  ])
}
