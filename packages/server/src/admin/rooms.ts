import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  CloseRequest,
  CloseRecord,
  Dashboard,
  ServerToClientEvents,
} from '@local-party/shared'
import { hostTransferTimers, roomStore } from '../state/roomStore'
import type { RoomState } from '../state/RoomState'
import { invalidateTransfers, activeTransfers } from '../state/transferState'
import { journal } from './journal'
import { platform } from './sourceQuality'
import { screening } from './screening'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
const all = () => Object.values(roomStore.getAllRooms())
const current = (room: RoomState) =>
  screening(room).live(hostTransferTimers.has(room.id))
export function dashboard(): Dashboard {
  const at = Date.now()
  return {
    platform: platform.read(at),
    rooms: all()
      .map(current)
      .sort(
        (a, b) =>
          Number(b.attention) - Number(a.attention) || b.started - a.started,
      ),
    at,
    writable: !!journal?.writable,
  }
}
export function tick() {
  const now = Date.now()
  for (const room of all()) screening(room).tick(now)
}

function end(io: RoomServer, room: RoomState, record?: CloseRecord) {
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
  await Promise.all(all().map(room => end(io, room)))
}

const pending = new Map<string, Promise<CloseRecord | null>>()
export async function closeRoom(io: RoomServer, request: CloseRequest) {
  const { sessionId } = request
  const running = pending.get(sessionId)
  if (running) return running
  const result = confirmClose(io, request)
  pending.set(sessionId, result)
  try {
    return await result
  } finally {
    pending.delete(sessionId)
  }
}

async function confirmClose(io: RoomServer, request: CloseRequest) {
  if (!journal) throw Error('记录服务不可用')
  const { sessionId, operation, reason, impact } = request
  const previous = await journal.lookup(operation)
  if (previous) return previous.sessionId === sessionId ? previous : null
  const room = all().find(r => screening(r).id === sessionId)
  if (!room) {
    const page = await journal.history({
      selected: sessionId,
      from: 0,
      to: 0,
      offset: 0,
    })
    return (
      page.operations.find(
        o => o.result === 'closed' || o.result === 'pending',
      ) ?? null
    )
  }
  const view = current(room)
  if (view.impact !== impact || screening(room).closing) return null
  const intent: CloseRecord = {
    sessionId,
    operation,
    at: Date.now(),
    reason,
    people: view.members.length,
    tasks: view.tasks.length,
    result: 'pending',
  }
  const existing = await journal.intent(intent)
  if (existing) return existing.sessionId === sessionId ? existing : null
  // Recheck after the disk round trip. No awaits between this guard and detachment.
  if (
    roomStore.getRoom(room.id) !== room ||
    screening(room).closing ||
    current(room).impact !== impact
  ) {
    const changed: CloseRecord = { ...intent, result: 'changed' }
    await journal.save([
      { session: { ...screening(room).summary }, operation: changed },
    ])
    return changed
  }
  const closed: CloseRecord = { ...intent, result: 'closed' }
  const saved = await end(io, room, closed)
  return saved ? closed : intent
}
