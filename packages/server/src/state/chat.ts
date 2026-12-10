import type { RoomState } from './RoomState'
import { randomUUID } from 'node:crypto'
import { mergeChatMessage, type ChatMessage } from '@local-party/shared'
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
  room.messages = mergeChatMessage(room.messages, message)
  io.to(room.id).emit('receive_message', message)
}
