import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import {
  registerP2PHandlers,
  endTransferOnLeave,
} from '../../socket/handlers/p2pHandler'
import { activeTransfers } from '../../state/transferState'
import { roomStore } from '../../state/roomStore'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'

function room() {
  const host = buildMockUser({ id: 'host', roomId: 'room' })
  const guest = buildMockUser({ id: 'guest', roomId: 'room' })
  const room = buildMockRoom({
    id: 'room',
    hostId: host.id,
    users: [host, guest],
    media: {
      revision: 1,
      file: { fileName: file.name, fileSize: file.size, fileHash: file.sha256 },
      playback: null,
      subtitle: null,
    },
  })
  vi.spyOn(roomStore, 'findRoomByUserSocketId').mockImplementation(id =>
    room.users.some(user => user.id === id) ? room : undefined,
  )
  const sent = vi.fn()
  const io = {
    to: (id: string) => ({
      emit: (name: string, ...args: unknown[]) => sent(id, name, ...args),
    }),
  }
  const setup = (id: string) => {
    const handlers = new Map<string, (...args: never[]) => void>()
    const socket = {
      id,
      on: (name: string, fn: (...args: never[]) => void) =>
        handlers.set(name, fn),
      emit: vi.fn(),
    }
    registerP2PHandlers(
      io as unknown as Server<ClientToServerEvents, ServerToClientEvents>,
      socket as unknown as Socket<ClientToServerEvents, ServerToClientEvents>,
    )
    return (event: string, ...args: unknown[]) =>
      handlers.get(event)?.(...(args as never[]))
  }
  return {
    host: setup(host.id),
    guest: setup(guest.id),
    room,
    sent,
    leave: (socketId: string) =>
      endTransferOnLeave(
        io as unknown as Server<ClientToServerEvents, ServerToClientEvents>,
        room.id,
        socketId,
      ),
  }
}
afterEach(() => {
  activeTransfers.clear()
  vi.restoreAllMocks()
})
const file = {
  name: 'movie.mp4',
  size: 7,
  type: 'video/mp4',
  sha256: 'a'.repeat(64),
}
describe('两人房间的文件分享', () => {
  it('只有房主可以发起，只有接收方确认完成才写一次聊天记录', () => {
    const r = room()
    r.guest('send_transfer_offer', 'wrong', file)
    expect(activeTransfers.size).toBe(0)
    r.host('send_transfer_offer', 'first', file)
    r.guest('accept_transfer', 'first')
    r.host('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toHaveLength(0)
    r.guest('end_transfer', 'first', { status: 'completed' })
    r.guest('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toHaveLength(1)
    expect(r.sent).toHaveBeenCalledWith('host', 'transfer_ended', 'first', {
      status: 'completed',
    })
    expect(activeTransfers.size).toBe(0)
  })
  it('拒绝、取消或离房会释放会话，迟到的旧事件不会结束下一笔传输', () => {
    const r = room()
    r.host('send_transfer_offer', '1', file)
    r.guest('end_transfer', '1', { status: 'rejected' })
    r.host('send_transfer_offer', '2', file)
    r.host('end_transfer', '1', { status: 'cancelled' })
    expect(activeTransfers.get('room')?.id).toBe('2')
    r.host('end_transfer', '2', { status: 'cancelled' })
    expect(activeTransfers.size).toBe(0)
    r.host('send_transfer_offer', '3', file)
    r.leave('guest')
    expect(activeTransfers.size).toBe(0)
    expect(r.sent).toHaveBeenCalledWith(
      'host',
      'transfer_ended',
      '3',
      expect.objectContaining({ status: 'failed' }),
    )
  })
})
