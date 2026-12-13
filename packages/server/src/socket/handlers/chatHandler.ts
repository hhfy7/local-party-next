import type { Server, Socket } from 'socket.io'
import { chatContent } from '@local-party/shared/videoLinks'
import {
  isActiveShare,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@local-party/shared'
import { roomStore } from '../../state/roomStore'
import { appendText } from '../../state/chat'

export function registerChatHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) {
  const currentRoom = () => roomStore.findRoomByUserSocketId(socket.id)
  socket.on('send_message', (data, reply) => {
    if (typeof reply !== 'function') return
    const room = currentRoom()
    const user = room?.users.find(member => member.id === socket.id)
    if (
      !room ||
      !user ||
      !data ||
      typeof data.content !== 'string' ||
      typeof data.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,128}$/.test(data.id)
    ) {
      reply({ success: false })
      return
    }
    const content = chatContent(data.content)
    if (!content) return reply({ success: false })
    appendText(io, room, user, { id: data.id, content })
    reply({ success: true })
  })

  socket.on('clear_chat_history', () => {
    const room = currentRoom()
    if (!room || room.hostId !== socket.id) return
    room.messages = room.messages.filter(isActiveShare)
    io.to(room.id).emit('chat_cleared')
  })
}
