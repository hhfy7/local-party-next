import { screening } from '../sessions/screening'
import { discardCandidate, type RoomState } from './RoomState'
import {
  MAINTENANCE_DRAIN_MS,
  ROOM_CAPACITY,
  type User,
} from '@local-party/shared'
import { log, roomFields } from '../logger'

// Keep Object.values snapshot order, including numeric room codes.
const rooms: Record<string, RoomState> = Object.create(null)
let draining = false
const membership = new Map<string, string>()
const cleanupTimers = new Map<string, NodeJS.Timeout>()
export const hostTransferTimers = new Map<
  string,
  { timer: NodeJS.Timeout; expectedHostClientId: string; deadline: number }
>()

// A shorter new retention period cannot cut off an existing host reservation.
export function roomExpiry(room: RoomState, now = Date.now()) {
  const protection = hostTransferTimers.get(room.id)
  const remaining = protection
    ? Math.round(protection.deadline - performance.now())
    : 0
  return (
    now + Math.max(room.writer.settings.emptyRoomMinutes * 60_000, remaining)
  )
}

export const roomStore = {
  maintenanceDeadline: null as number | null,
  // Check on admission too: even a busy event loop must enforce the cutoff.
  isDraining: () =>
    draining ||
    (roomStore.maintenanceDeadline !== null &&
      Date.now() >= roomStore.maintenanceDeadline - MAINTENANCE_DRAIN_MS),
  setDraining: (value: boolean) => {
    draining = value
    if (!value) roomStore.maintenanceDeadline = null
  },
  activeRoomCount: () =>
    Object.values(rooms).filter(
      room => room.users.length > 0 || hostTransferTimers.has(room.id),
    ).length,
  getRoom: (roomId: string) => rooms[roomId],

  createRoom(room: RoomState) {
    if (
      room.users.length > ROOM_CAPACITY ||
      new Set(room.users.map(user => user.clientId)).size !==
        room.users.length ||
      new Set(room.users.map(user => user.id)).size !== room.users.length
    )
      throw new Error('Invalid room members')
    roomStore.deleteRoom(room.id)
    room.memberOrder = new Map(
      room.users.map((user, index) => [user.clientId, index]),
    )
    rooms[room.id] = room
    for (const user of room.users) membership.set(user.id, room.id)
    return room
  },

  addMember(room: RoomState, user: User) {
    if (
      room.users.length >= ROOM_CAPACITY ||
      room.users.some(member => member.clientId === user.clientId) ||
      membership.has(user.id)
    )
      throw new Error('Invalid room membership')
    const order = (room.memberOrder ??= new Map())
    if (!order.has(user.clientId)) order.set(user.clientId, order.size)
    delete room.emptyUntil
    room.users.push(user)
    room.users.sort(
      (a, b) => (order.get(a.clientId) ?? 0) - (order.get(b.clientId) ?? 0),
    )
    membership.set(user.id, room.id)
  },

  removeMember(room: RoomState, socketId: string) {
    const index = room.users.findIndex(user => user.id === socketId)
    if (index < 0) return undefined
    const [member] = room.users.splice(index, 1)
    if (!member) return
    if (!room.users.length) room.emptyUntil = roomExpiry(room)
    discardCandidate(member)
    if (membership.get(socketId) === room.id) membership.delete(socketId)
    return member
  },

  deleteRoom(roomId: string) {
    roomStore.cancelCleanup(roomId)
    roomStore.cancelHostProtection(roomId)
    const room = rooms[roomId]
    if (!room) return false
    if (!screening(room).closing) void screening(room).end('empty')
    for (const user of room.users) {
      discardCandidate(user)
      if (membership.get(user.id) === roomId) membership.delete(user.id)
    }
    return delete rooms[roomId]
  },

  scheduleCleanup(roomId: string) {
    roomStore.cancelCleanup(roomId)
    const current = rooms[roomId]
    if (!current) return
    current.emptyUntil ??= roomExpiry(current)
    cleanupTimers.set(
      roomId,
      setTimeout(
        () => {
          const room = rooms[roomId]
          if (room && room.users.length === 0) {
            roomStore.deleteRoom(roomId)
            log('room.expired', { ...roomFields(room) })
          } else cleanupTimers.delete(roomId)
        },
        Math.max(0, current.emptyUntil - Date.now()),
      ),
    )
  },

  cancelCleanup(roomId: string) {
    clearTimeout(cleanupTimers.get(roomId))
    cleanupTimers.delete(roomId)
  },

  cancelHostProtection(roomId: string) {
    clearTimeout(hostTransferTimers.get(roomId)?.timer)
    hostTransferTimers.delete(roomId)
  },

  getAllRooms: () => Object.values(rooms),

  findRoomByUserSocketId(socketId: string) {
    const id = membership.get(socketId)
    return id ? rooms[id] : undefined
  },

  findConfirmedMember(socketId: string) {
    const room = roomStore.findRoomByUserSocketId(socketId)
    const user = room?.users.find(member => member.id === socketId)
    if (!room || !user || user.awaitingReceipt || screening(room).closing)
      return
    return { room, user }
  },
}
