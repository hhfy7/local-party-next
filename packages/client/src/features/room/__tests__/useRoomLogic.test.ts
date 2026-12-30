import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { assert, afterEach, expect, it, vi } from 'vitest'
import { useRoomLogic } from '../useRoomLogic'
import { useAppStore } from '@/stores/useAppStore'
import { saveRoomSession, getRoomSession, saveNickname } from '@/utils/storage'

const { listeners, socket } = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const socket = {
    id: 'old',
    connected: true,
    active: true,
    on: (event: string, handler: (...args: unknown[]) => void) =>
      listeners.set(event, handler),
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
  }
  return { listeners, socket }
})
vi.mock('socket.io-client', () => ({ io: () => socket }))

afterEach(() => {
  act(() => {
    useAppStore.getState().leaveRoom()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })
  localStorage.clear()
})
it('连接变更时使用房间恢复凭据重入，每个新连接尝试一次', async () => {
  const roomId = 'ROOM1'
  const oldUser = {
    username: '房主',
    roomId,
    id: 'old',
    alias: 'A',
    clientId: 'saved-client-id',
  }
  const session = {
    instanceId: 'old-room',
    resumeToken: 'private-resume-token',
  }
  const newer = { instanceId: 'new-room', resumeToken: 'replacement' }
  saveRoomSession(roomId, newer)
  saveNickname('新标签')
  useAppStore.getState().connect()
  useAppStore.setState({
    roomId,
    currentUser: oldUser,
    connected: true,
    requestId: 'old-request',
    ...session,
  })
  const { unmount } = renderHook(() => useRoomLogic(roomId), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, null, children),
  })
  expect(socket.emit).not.toHaveBeenCalled()
  act(() => {
    socket.connected = false
    listeners.get('disconnect')?.()
    socket.id = 'new'
    socket.connected = true
    listeners.get('connect')?.()
    listeners.get('connect')?.()
  })
  await waitFor(() => expect(socket.emit).toHaveBeenCalledTimes(1))
  expect(socket.emit).toHaveBeenCalledWith(
    'join_room',
    expect.objectContaining({
      roomId,
      clientId: oldUser.clientId,
      session,
      previousRequestId: 'old-request',
      username: oldUser.username,
    }),
    expect.any(Function),
  )
  await act(async () => {
    const call = socket.emit.mock.calls[0]
    assert.isDefined(call)
    call[2](null, {
      success: false,
      code: 'identity_conflict',
      error: '凭据已过期',
    })
  })
  expect(getRoomSession(roomId)).toEqual(newer)
  expect(useAppStore.getState().currentUser).toBeNull()
  // Subsequent transport reconnects must not silently read the new tab's key.
  await act(async () => {
    socket.connected = false
    listeners.get('disconnect')?.()
    socket.id = 'late'
    socket.connected = true
    listeners.get('connect')?.()
  })
  expect(socket.emit).toHaveBeenCalledOnce()
  unmount()
})
it('P1-05 主动离开后路由仍挂载一轮不应自动重入', async () => {
  const roomId = 'ROOM1'
  const socket = {
    id: 'connected',
    connected: true,
    active: true,
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    emitWithAck: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
  }
  localStorage.setItem(
    'lp_username',
    JSON.stringify({ value: '房主', expiresAt: Date.now() + 60_000 }),
  )
  useAppStore.setState({
    connected: true,
    socket: socket as unknown as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
    roomId,
    currentUser: {
      id: socket.id,
      roomId,
      username: '房主',
      alias: 'A',
      clientId: 'host',
    },
    requestId: 'entry',
  })
  const { unmount } = renderHook(() => useRoomLogic(roomId), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, null, children),
  })
  await act(async () => {
    useAppStore.getState().leaveRoom()
  })
  expect(socket.emitWithAck).not.toHaveBeenCalled()
  expect(socket.emit).toHaveBeenCalledTimes(1)
  expect(socket.emit).toHaveBeenCalledWith('leave_room', 'entry')
  unmount()
})
