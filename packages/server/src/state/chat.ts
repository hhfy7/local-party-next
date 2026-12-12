import type { RoomState } from './RoomState'
import { randomUUID } from 'node:crypto'
import {
  mergeChatMessage,
  MAX_CONTENT_LEN,
  type ChatMessage,
  type User,
} from '@local-party/shared'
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

export function appendText(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  room: RoomState,
  user: User,
  data: Parameters<ClientToServerEvents['send_message']>[0],
) {
  const id = user.clientId + ':' + data.id
  const receipts = (room.chatReceipts ??= new Map())
  const now = Date.now()
  // Keep acknowledgement IDs beyond the visible history; retries do not duplicate messages.
  for (const [key, time] of receipts) {
    if (now - time > 15 * 60_000) receipts.delete(key)
    else break
  }
  if (!receipts.has(id) && !room.messages.some(message => message.id === id)) {
    receipts.set(id, now)
    while (receipts.size > 2048) receipts.delete(receipts.keys().next().value!)
    appendMessage(
      io,
      room,
      {
        type: 'text',
        memberId: user.clientId,
        username: user.username,
        content: data.content.trim().substring(0, MAX_CONTENT_LEN),
      },
      id,
    )
  }
}
