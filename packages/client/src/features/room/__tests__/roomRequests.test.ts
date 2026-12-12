import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoomReply } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import {
  getLastRoom,
  getRoomSession,
  saveLastRoom,
  saveRoomSession,
} from '@/utils/storage'
import { cancelRoomRequest, requestRoom } from '../roomRequests'

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
})

describe('房间请求生命周期', () => {
  it('粘贴过期的同号邀请不会发送或清除新场恢复凭据', async () => {
    const saved = { roomId: 'ROOM1', sessionId: 'current' }
    saveLastRoom(saved)
    saveRoomSession(saved.roomId, saved.sessionId, 'current-resume-token')
    const socket = {
      connected: true,
      timeout: vi.fn().mockReturnThis(),
      emitWithAck: vi
        .fn()
        .mockResolvedValue({ success: false, code: 'session_ended' }),
    }
    useAppStore.setState({
      socket: socket as unknown as NonNullable<
        ReturnType<typeof useAppStore.getState>['socket']
      >,
    })
    await requestRoom({
      kind: 'join',
      input: { username: '访客', roomId: 'room1', sessionId: 'ended' },
    })
    expect(socket.emitWithAck).toHaveBeenCalledWith(
      'join_room',
      expect.objectContaining({
        roomId: saved.roomId,
        sessionId: 'ended',
        resumeToken: undefined,
      }),
    )
    expect(getLastRoom()).toEqual(saved)
    expect(getRoomSession(saved.roomId, saved.sessionId)).toBe(
      'current-resume-token',
    )
  })

  it.each([
    ['sid', 1],
    ['new-session', 0],
  ] as const)(
    '路由离开后收到创建确认，释放原场且不影响同号新场 %s',
    async (sessionId, calls) => {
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
      useAppStore.setState({ roomId: 'ROOM1', sessionId })
      reply({ success: true, roomId: 'ROOM1', sessionId: 'sid' })
      expect((await request).success).toBe(false)
      expect(leaveRoom).toHaveBeenCalledTimes(calls)
    },
  )
})
