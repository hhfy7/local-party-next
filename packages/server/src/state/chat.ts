import type { RoomState } from './RoomState'
import { randomUUID } from 'node:crypto'
import {
  mergeChatMessage,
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

// Both budgets are checked before spending either. A room owns at most
// perRoom entries, including those of members who have since reconnected.
export function chatLimit(
  windowMs: number,
  perMember: number,
  perRoom: number,
) {
  const windows = new WeakMap<RoomState, { sender: string; at: number }[]>()
  return (room: RoomState, sender: string) => {
    const now = Date.now()
    const recent = (windows.get(room) ?? []).filter(a => a.at > now - windowMs)
    const own = recent.filter(a => a.sender === sender)
    const blockedUntil = Math.max(
      recent.length >= perRoom ? recent[0]!.at + windowMs : 0,
      own.length >= perMember ? own[0]!.at + windowMs : 0,
    )
    if (blockedUntil > now) return Math.ceil((blockedUntil - now) / 1000)
    recent.push({ sender, at: now })
    windows.set(room, recent)
    return 0
  }
}

const messageWait = chatLimit(10_000, 15, 45)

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
  return message
}

export function claimMessage(
  room: RoomState,
  user: User,
  requestId: string,
):
  | { success: true; id?: string }
  | { success: false; retryAfterSeconds: number } {
  const id = user.clientId + ':' + requestId
  const receipts = (room.chatReceipts ??= new Map())
  const now = Date.now()
  // Keep acknowledgement IDs beyond the visible history; retries do not duplicate messages.
  for (const [key, time] of receipts) {
    if (now - time > 15 * 60_000) receipts.delete(key)
    else break
  }
  if (receipts.has(id) || room.messages.some(message => message.id === id))
    return { success: true }
  const retryAfterSeconds = messageWait(room, user.clientId)
  if (retryAfterSeconds) return { success: false, retryAfterSeconds }
  receipts.set(id, now)
  while (receipts.size > 2048) receipts.delete(receipts.keys().next().value!)
  return { success: true, id }
}
