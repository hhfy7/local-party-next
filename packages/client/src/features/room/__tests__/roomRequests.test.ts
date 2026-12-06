import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomReply } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { cancelRoomRequest, requestRoom } from '../roomRequests'

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
})

describe('房间请求生命周期', () => {
  it('路由离开后收到创建确认，释放未继续使用的房间', async () => {
    let reply!: (value: RoomReply) => void
    const response = new Promise<RoomReply>(resolve => {
      reply = resolve
    })
    const socket = {
      connected: true,
      timeout: vi.fn().mockReturnThis(),
      emitWithAck: vi.fn(() => response),
    }
    const leaveRoom = vi.fn()
    useAppStore.setState({
      socket: socket as unknown as NonNullable<
        ReturnType<typeof useAppStore.getState>['socket']
      >,
      leaveRoom,
    })
    const request = requestRoom({
      kind: 'create',
      input: { username: '房主', roomName: '测试' },
    })
    cancelRoomRequest()
    useAppStore.setState({ roomId: 'ROOM1' })
    reply({ success: true, roomId: 'ROOM1' })
    expect((await request).success).toBe(false)
    expect(leaveRoom).toHaveBeenCalledOnce()
  })
})
