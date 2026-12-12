import { afterEach, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerChatHandlers } from '../../socket/handlers/chatHandler'
import { roomStore } from '../../state/roomStore'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'

afterEach(() => {
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})
it('聊天确认 ID 在历史滚出后仍然去重', () => {
  const host = buildMockUser({ id: 'host' })
  const room = buildMockRoom({ users: [host], hostId: host.id })
  roomStore.createRoom(room)
  const handlers = new Map<string, (...args: never[]) => void>()
  const io = { to: () => ({ emit: vi.fn() }) } as unknown as Server<
    ClientToServerEvents,
    ServerToClientEvents
  >
  registerChatHandlers(io, {
    id: host.id,
    on: (event: string, handler: (...args: never[]) => void) =>
      handlers.set(event, handler),
  } as unknown as Socket<ClientToServerEvents, ServerToClientEvents>)
  const reply = vi.fn()
  const send = (id: string) =>
    handlers.get('send_message')?.(...([{ id, content: id }, reply] as never[]))
  for (let i = 0; i < 110; i++) send('msg-' + i)
  expect(room.messages).toHaveLength(100)
  expect(room.messages.some(item => item.content === 'msg-0')).toBe(false)
  send('msg-0')
  expect(room.messages.some(item => item.content === 'msg-0')).toBe(false)
  expect(reply).toHaveBeenLastCalledWith({ success: true })
})
