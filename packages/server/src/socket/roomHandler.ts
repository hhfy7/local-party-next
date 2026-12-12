import type { SessionWriter } from '../sessions/records'
import { receiveDiagnostic } from '../socket/diagnostic'
import { registerChatHandlers } from './handlers/chatHandler'
import { registerSourceHandlers } from './handlers/sourceHandler'
import { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerAuthHandlers } from './handlers/authHandler'
import { registerSyncHandlers } from './handlers/syncHandler'
import { registerP2PHandlers } from './handlers/p2pHandler'

export const registerRoomHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  writer: SessionWriter,
) => {
  registerAuthHandlers(io, socket, writer)
  registerChatHandlers(io, socket)
  registerSyncHandlers(io, socket)
  socket.on('diagnostic', receiveDiagnostic(socket.id))
  registerSourceHandlers(io, socket)
  registerP2PHandlers(io, socket)
}
