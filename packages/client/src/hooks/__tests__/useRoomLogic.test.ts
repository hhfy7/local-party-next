import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { useRoomLogic } from '../useRoomLogic'
import { useAppStore } from '@/stores/useAppStore'
import { saveRoomSession } from '@/utils/storage'

afterEach(() => {
  act(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
  })
  localStorage.clear()
})
it('连接变更时使用房间恢复凭据重入，每个新连接尝试一次', async () => {
  const roomId = 'room'
  const oldUser = {
    username: '房主',
    roomId,
    id: 'old',
    clientId: 'saved-client-id',
  }
  const socket = {
    id: 'old',
    connected: true,
    active: true,
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    timeout: vi.fn().mockReturnThis(),
  }
  localStorage.setItem('lp_client_id', oldUser.clientId)
  saveRoomSession(roomId, 'private-resume-token')
  useAppStore.setState({
    socket: socket as unknown as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
    connected: true,
    roomId,
    currentUser: oldUser,
  })
  renderHook(() => useRoomLogic(roomId), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(MemoryRouter, null, children),
  })
  expect(socket.emit).not.toHaveBeenCalled()
  act(() => {
    useAppStore.setState({ connected: false })
  })
  socket.id = 'new'
  act(() => {
    useAppStore.setState({ connected: true })
  })
  await waitFor(() => expect(socket.emit).toHaveBeenCalledTimes(1))
  expect(socket.emit).toHaveBeenCalledWith(
    'join_room',
    expect.objectContaining({
      roomId,
      clientId: oldUser.clientId,
      resumeToken: 'private-resume-token',
      username: oldUser.username,
    }),
    expect.any(Function),
  )
})
