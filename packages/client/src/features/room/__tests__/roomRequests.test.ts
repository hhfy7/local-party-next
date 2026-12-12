import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomReply } from '@local-party/shared'
import { emptyMedia } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import {
  getRoomSession,
  saveRoomSession,
  getLastRoom,
  saveLastRoom,
} from '@/utils/storage'

afterEach(() => {
  useAppStore.getState().leaveRoom()
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
})

function connect() {
  const pending: {
    requestId: string
    reply: (error: Error | null, value?: RoomReply) => void
  }[] = []
  const socket = {
    id: 'first',
    connected: true,
    timeout: vi.fn().mockReturnThis(),
    emit: vi.fn(
      (
        event: string,
        data: { requestId: string },
        reply: (typeof pending)[number]['reply'],
      ) => {
        if (event === 'create_room' || event === 'join_room')
          pending.push({ requestId: data.requestId, reply })
      },
    ),
  }
  useAppStore.setState({
    connected: true,
    socket: socket as unknown as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
  })
  const create = () =>
    useAppStore.getState().requestRoom({
      kind: 'create',
      input: { username: '房主', roomName: '测试' },
    })
  function success(index: number) {
    const { requestId, reply } = pending[index]
    reply(null, {
      success: true,
      requestId,
      roomId: 'ROOM1',
      alias: 'A',
      instanceId: 'instance-' + index,
      roomName: '测试',
      hostId: socket.id,
      users: [
        {
          id: socket.id,
          username: '房主',
          clientId: 'client',
          roomId: 'ROOM1',
        },
      ],
      history: [],
      media: emptyMedia(),
      resumeToken: 'token-' + index,
    })
  }
  return { socket, pending, create, success }
}

describe('P1-04 房间请求生命周期', () => {
  it('旧邀请不携带或清除同一房号的新场凭据', async () => {
    const { socket, pending } = connect()
    const session = { instanceId: 'current', resumeToken: 'secret' }
    saveRoomSession('ROOM1', session)
    saveLastRoom('ROOM1')
    const request = useAppStore.getState().requestRoom({
      kind: 'join',
      input: { roomId: 'ROOM1', username: '用户', instanceId: 'old' },
    })
    expect(socket.emit).toHaveBeenCalledWith(
      'join_room',
      expect.objectContaining({ instanceId: 'old', session: undefined }),
      expect.any(Function),
    )
    pending[0].reply(null, {
      success: false,
      code: 'session_ended',
      error: '本场放映已结束',
    })
    expect(await request).toMatchObject({ code: 'session_ended' })
    expect(getRoomSession('ROOM1')).toEqual(session)
    expect(getLastRoom()).toBe('ROOM1')
  })
  it('路由离开后立即撤销原请求，迟到确认不能误退同号新场次', async () => {
    const { create, socket, pending, success } = connect()
    const old = create()
    useAppStore.getState().cancelRoomRequest()
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending[0].requestId)
    const current = create()
    success(1)
    success(0)
    expect(await old).toMatchObject({ success: false, code: 'cancelled' })
    expect(await current).toMatchObject({ success: true })
    expect(useAppStore.getState().instanceId).toBe('instance-1')
    expect(getRoomSession('ROOM1')).toEqual({
      instanceId: 'instance-1',
      resumeToken: 'token-1',
    })
    expect(socket.emit).toHaveBeenLastCalledWith(
      'room_received',
      pending[1].requestId,
      true,
    )
  })
  it('超时后不落盘，不接受旧的成功快照，下一次可以重试', async () => {
    const { create, socket, pending, success } = connect()
    const old = create()
    pending[0].reply(new Error('timeout'))
    expect(await old).toMatchObject({ success: false, code: 'timeout' })
    expect(socket.emit).toHaveBeenCalledWith('leave_room', pending[0].requestId)
    success(0)
    expect(getRoomSession('ROOM1')).toBeUndefined()
    expect(useAppStore.getState().roomId).toBeNull()
    const current = create()
    success(1)
    expect(await current).toMatchObject({ success: true })
  })
  it('旧连接的确认不能写入房间或向新连接发出退出', async () => {
    const { create, socket, success } = connect()
    const old = create()
    socket.id = 'new'
    success(0)
    expect(await old).toMatchObject({ success: false, code: 'cancelled' })
    expect(useAppStore.getState().roomId).toBeNull()
    expect(socket.emit).toHaveBeenCalledTimes(1)
  })
})
