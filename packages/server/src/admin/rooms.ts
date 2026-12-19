import { log, roomFields } from '../logger'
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
import { endRoom } from '../state/roomLifecycle'
import type { Journal } from '../storage/journal'
import { platform } from '../sessions/sourceQuality'
import { screening } from '../sessions/screening'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
const all = () => Object.values(roomStore.getAllRooms())
const current = (room: RoomState) =>
  screening(room).live(hostTransferTimers.has(room.id))
export function dashboard(journal: Journal): Dashboard {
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
    writable: journal.writable,
  }
}
const pending = new Map<string, Promise<CloseRecord | null>>()
export function settleClosures() {
  return Promise.allSettled(pending.values())
}

export async function closeRoom(
  io: RoomServer,
  journal: Journal,
  request: CloseRequest,
) {
  const { sessionId } = request
  const running = pending.get(sessionId)
  if (running) return running
  const result = confirmClose(io, journal, request)
  pending.set(sessionId, result)
  try {
    return await result
  } finally {
    pending.delete(sessionId)
  }
}

async function confirmClose(
  io: RoomServer,
  journal: Journal,
  request: CloseRequest,
) {
  const { sessionId, operation, reason, impact } = request
  const previous = await journal.lookup(operation)
  if (previous) return previous.sessionId === sessionId ? previous : null
  const room = all().find(r => screening(r).id === sessionId)
  if (!room) {
    const page = await journal.history({
      selected: sessionId,
      summaryOnly: true,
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
    const saved = await journal.save([
      { session: { ...screening(room).summary }, operation: changed },
    ])
    reportClose(room, changed, saved)
    return changed
  }
  const closed: CloseRecord = { ...intent, result: 'closed' }
  const saved = await endRoom(io, room, closed)
  reportClose(room, closed, !!saved)
  return saved ? closed : intent
}

function reportClose(room: RoomState, record: CloseRecord, recorded: boolean) {
  log(
    record.result === 'closed' ? 'admin.room_closed' : 'admin.close_changed',
    {
      ...roomFields(room),
      reason: record.reason,
      members: record.people,
      tasks: record.tasks,
      recorded,
    },
  )
}
