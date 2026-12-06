import type { RoomState } from './RoomState'
import { randomUUID } from 'node:crypto'
import { MAX_MESSAGES, type ChatMessage } from '@local-party/shared'
import type { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'

type MessageInput<T = ChatMessage> = T extends ChatMessage
  ? Omit<T, 'id' | 'timestamp'>
  : never

export function appendMessage(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: RoomState,
  input: MessageInput,
  id: string = randomUUID(),
) {
  const message: ChatMessage = {
    ...input,
    id,
    timestamp: Date.now(),
  }
  room.messages.push(message)
  if (room.messages.length > MAX_MESSAGES)
    room.messages.splice(0, room.messages.length - MAX_MESSAGES)
  io.to(room.id).emit('receive_message', message)
}
