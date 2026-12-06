import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { roomStore, hostTransferTimers } from './roomStore'
import { resetMedia, snapshotMedia } from './media'
import { appendMessage } from './chat'
import { endTransferOnLeave } from '../socket/handlers/p2pHandler'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
type RoomSocket = Socket<ClientToServerEvents, ServerToClientEvents>
const HOST_RECOVERY_MS = 5000

export function leaveRoom(io: RoomServer, socket: RoomSocket) {
  const room = roomStore.findRoomByUserSocketId(socket.id)
  if (!room) return
  const member = roomStore.removeMember(room, socket.id)
  if (!member) return
  endTransferOnLeave(io, room.id, socket.id)
  socket.leave(room.id)
  io.to(room.id).emit('user_left', socket.id)
  if (room.hostId !== socket.id) {
    if (!room.users.length && !hostTransferTimers.has(room.id))
      roomStore.scheduleCleanup(room.id)
    return
  }
  roomStore.cancelHostProtection(room.id)
  const timer = setTimeout(() => {
    const current = roomStore.getRoom(room.id)
    if (!current || hostTransferTimers.get(room.id)?.timer !== timer) return
    hostTransferTimers.delete(room.id)
    if (!current.users.length) {
      roomStore.scheduleCleanup(room.id)
      return
    }
    const host = current.users[0]
    current.hostId = host.id
    current.hostMemberId = host.clientId
    resetMedia(current, null)
    io.to(current.id).emit('host_updated', host.id)
    io.to(current.id).emit('media_updated', snapshotMedia(current))
    appendMessage(io, current, {
      type: 'system',
      kind: 'host',
      content: `房主已移交给 ${host.username}`,
    })
  }, HOST_RECOVERY_MS)
  hostTransferTimers.set(room.id, {
    timer,
    expectedHostClientId: member.clientId,
  })
}
