import { io, type Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'

// Use the client's installed Socket.IO version and the same event types as the app.
export type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>

export function connectRoom(base: string, ackTimeout: number) {
  const socket: RoomSocket = io(base, {
    transports: ['websocket'],
    reconnection: false,
    ackTimeout,
  })
  socket.on('confirm_room', (_, answer) => answer(true))
  return socket
}
