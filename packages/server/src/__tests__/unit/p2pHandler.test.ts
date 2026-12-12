import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerP2PHandlers } from '../../socket/handlers/p2pHandler'
import {
  activeTransfers,
  endTransferOnLeave,
  promoteTransfers,
  finishTransfer,
} from '../../state/transferState'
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
      source: {
        kind: 'file',
        file: {
          fileName: file.name,
          fileSize: file.size,
          fileHash: file.sha256,
        },
      },
      playback: null,
      subtitle: null,
    },
  })
  vi.spyOn(roomStore, 'findRoomByUserSocketId').mockImplementation(id =>
    room.users.some(user => user.id === id) ? room : undefined,
  )
  vi.spyOn(roomStore, 'getRoom').mockReturnValue(room)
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
  it('一条分享记录从邀请更新至确认完成，发送者无法提前标记成功', () => {
    const r = room()
    r.guest(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'wrong', receiverId: 'host' }],
      vi.fn(),
    )
    expect(activeTransfers.size).toBe(0)
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'first', receiverId: 'guest' }],
      vi.fn(),
    )
    expect(r.room.messages).toMatchObject([
      { state: { status: 'offered' }, revision: 1, position: 0 },
    ])
    r.guest('accept_transfer', 'first')
    r.host('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toMatchObject([
      { type: 'share', content: file.name, state: { status: 'accepted' } },
    ])
    r.guest('end_transfer', 'first', { status: 'completed' })
    r.guest('end_transfer', 'first', { status: 'completed' })
    expect(r.room.messages).toMatchObject([
      { type: 'share', state: { status: 'completed' } },
    ])
    expect(r.sent).toHaveBeenCalledWith('host', 'transfer_ended', 'first', {
      status: 'completed',
    })
    expect(activeTransfers.size).toBe(0)
  })
  it('拒绝、取消或离房会释放会话，迟到的旧事件不会结束下一笔传输', () => {
    const r = room()
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '1', receiverId: 'guest' }],
      vi.fn(),
    )
    r.guest('end_transfer', '1', { status: 'rejected' })
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '2', receiverId: 'guest' }],
      vi.fn(),
    )
    r.host('end_transfer', '1', { status: 'cancelled' })
    expect(activeTransfers.get('2')?.id).toBe('2')
    r.host('end_transfer', '2', { status: 'cancelled' })
    expect(activeTransfers.size).toBe(0)
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: '3', receiverId: 'guest' }],
      vi.fn(),
    )
    r.leave('guest')
    expect(
      r.room.messages.map(m => m.type === 'share' && m.state.status),
    ).toEqual(['rejected', 'cancelled', 'failed'])
    expect(activeTransfers.size).toBe(0)
    expect(r.sent).toHaveBeenCalledWith(
      'host',
      'transfer_ended',
      '3',
      expect.objectContaining({ status: 'failed' }),
    )
  })
})

it('单次最多邀请两位，整批校验后才建卡；之后可继续分享', () => {
  const r = room()
  for (const id of ['b', 'c', 'd'])
    r.room.users.push(buildMockUser({ id, roomId: r.room.id }))
  const ack = vi.fn()
  const offer = (...peers: string[]) =>
    r.host(
      'send_transfer_offer',
      file,
      1,
      peers.map(id => ({ id, receiverId: id })),
      ack,
    )
  offer('guest', 'b', 'c')
  expect(ack).toHaveBeenLastCalledWith(
    expect.objectContaining({ success: false, code: 'invalid_input' }),
  )
  offer('guest', 'missing')
  expect(ack).toHaveBeenLastCalledWith(
    expect.objectContaining({ success: false, code: 'member_missing' }),
  )
  expect(r.room.messages).toHaveLength(0)
  expect(activeTransfers.size).toBe(0)
  offer('guest', 'b')
  expect(ack).toHaveBeenLastCalledWith({ success: true })
  offer('c', 'd')
  expect(ack).toHaveBeenLastCalledWith({ success: true })
  expect([...activeTransfers.keys()]).toEqual(['guest', 'b', 'c', 'd'])
  expect(r.room.messages).toHaveLength(4)
})

it('同时接受三个分享时，仅两笔占用发送槽，释放后按队列继续', () => {
  const sent = vi.fn()
  const io = {
    to: (id: string) => ({
      emit: (name: string, ...args: unknown[]) => sent(id, name, ...args),
    }),
  } as unknown as Server<ClientToServerEvents, ServerToClientEvents>
  for (const id of ['one', 'two', 'three']) {
    activeTransfers.set(id, {
      id,
      roomId: 'room',
      revision: 1,
      senderId: 'host',
      receiverId: id,
      phase: 'queued',
    })
  }
  promoteTransfers(io, 'room')
  expect([...activeTransfers.values()].map(session => session.phase)).toEqual([
    'active',
    'active',
    'queued',
  ])
  finishTransfer(io, activeTransfers.get('one')!, { status: 'cancelled' })
  expect(activeTransfers.get('three')?.phase).toBe('active')
  expect(sent).toHaveBeenCalledWith('three', 'transfer_accepted', 'three')
})

it('P1-03 页面一直没加载时，服务端在 120 秒撤销邀请，迟到接受不能排队', () => {
  vi.useFakeTimers()
  try {
    const r = room()
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'slow', receiverId: 'guest' }],
      vi.fn(),
    )
    vi.advanceTimersByTime(119_999)
    expect(activeTransfers.get('slow')?.phase).toBe('invited')
    vi.advanceTimersByTime(1)
    r.guest('accept_transfer', 'slow')
    expect(activeTransfers.size).toBe(0)
    expect(r.room.messages[0]).toMatchObject({
      state: { status: 'failed', reason: '分享邀请已超时' },
    })
    r.host(
      'send_transfer_offer',
      file,
      1,
      [{ id: 'retry', receiverId: 'guest' }],
      vi.fn(),
    )
    r.guest('accept_transfer', 'retry')
    vi.advanceTimersByTime(120_000)
    expect(activeTransfers.get('retry')?.phase).toBe('active')
  } finally {
    vi.useRealTimers()
  }
})

it('A3 只分享已发布目标，准备存储时已自行匹配的接收者不再占槽', () => {
  const r = room()
  r.host(
    'send_transfer_offer',
    { ...file, name: 'private.mp4' },
    1,
    [{ id: 'race', receiverId: 'guest' }],
    vi.fn(),
  )
  expect(r.room.messages).toMatchObject([{ content: file.name }])
  expect(r.sent).toHaveBeenCalledWith(
    'guest',
    'receive_transfer_offer',
    'race',
    file,
    1,
  )
  r.room.users[1].matchedRevision = 1
  r.room.users[1].playbackStatus = 'failed'
  r.guest('accept_transfer', 'race')
  expect(activeTransfers.size).toBe(0)
  expect(r.room.messages[0]).toMatchObject({ state: { status: 'cancelled' } })
  const reply = vi.fn()
  r.host(
    'send_transfer_offer',
    file,
    1,
    [{ id: 'race2', receiverId: 'guest' }],
    reply,
  )
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ success: false, code: 'invalid_media' }),
  )
})
