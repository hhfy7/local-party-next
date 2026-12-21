import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ResumeStatus } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import {
  getLastRoom,
  getRoomSession,
  saveLastRoom,
  saveRoomSession,
} from '@/utils/storage'
import { useLastRoom } from '../useLastRoom'

const session = { instanceId: 'original', resumeToken: 'private' }
const available = { status: 'available', remainingMs: null } as const
const expected = { roomId: 'ROOM1', instanceId: session.instanceId }

beforeEach(() => {
  vi.useFakeTimers()
  saveLastRoom('ROOM1')
  saveRoomSession('ROOM1', session)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
})

type Ack = (error: Error | null, status?: ResumeStatus) => void

function setup(enabled = true) {
  const emit = vi.fn<(_event: string, _data: unknown, ack: Ack) => void>()
  const socket = {
    connected: true,
    id: 'first',
    timeout: vi.fn().mockReturnThis(),
    emit,
  }
  useAppStore.setState({
    connected: true,
    socket: socket as unknown as AppState['socket'],
  })
  const view = renderHook((active: boolean) => useLastRoom(active), {
    initialProps: enabled,
  })
  function reply(index: number, status: ResumeStatus | Error) {
    const ack = emit.mock.calls[index]?.[2]
    if (!ack) throw new Error('缺少第 ' + (index + 1) + ' 次回房核对')
    act(() => {
      if (status instanceof Error) ack(status)
      else ack(null, status)
    })
  }
  return { ...view, emit, socket, reply }
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

it('只有房号、缺少对应场次的凭据时，不用裸房号探测或提供回房', () => {
  saveLastRoom('ROOM2')
  const { result, emit } = setup()
  expect(result.current.last).toBeNull()
  expect(emit).not.toHaveBeenCalled()
})

it('核对超时后保留原凭据，十秒后重查，无需刷新就能恢复入口', () => {
  const { result, emit, socket, reply } = setup()
  expect(socket.timeout).toHaveBeenCalledWith(3000)
  reply(0, new Error('timeout'))
  advance(9999)
  expect(emit).toHaveBeenCalledTimes(1)
  expect(result.current.last).toBeNull()
  expect(getRoomSession('ROOM1')).toEqual(session)
  advance(1)
  reply(1, available)
  expect(result.current.last).toEqual(expected)
})

it('暂时不能入房时保留记录，三十秒后席位恢复才显示入口', () => {
  const { result, emit, reply } = setup()
  reply(0, { status: 'unavailable' })
  advance(29999)
  expect(result.current.last).toBeNull()
  expect(getLastRoom()).toBe('ROOM1')
  expect(emit).toHaveBeenCalledTimes(1)
  advance(1)
  reply(1, available)
  expect(result.current.last).toEqual(expected)
})

it('空房计时扣除响应路上的时间，到点先隐藏，朋友已回来时重新显示', () => {
  const { result, emit, reply } = setup()
  advance(800)
  reply(0, { status: 'available', remainingMs: 5000 })
  advance(4199)
  expect(result.current.last).toEqual(expected)
  advance(1)
  expect(result.current.last).toBeNull()
  expect(emit).toHaveBeenCalledTimes(2)
  reply(1, available)
  expect(result.current.last).toEqual(expected)
  expect(getLastRoom()).toBe('ROOM1')
})

it('回包到达时空房期限已过，不能闪现可点击入口或立即循环请求', () => {
  const { result, emit, reply } = setup()
  advance(600)
  reply(0, { status: 'available', remainingMs: 500 })
  expect(result.current.last).toBeNull()
  advance(999)
  expect(emit).toHaveBeenCalledTimes(1)
  advance(1)
  reply(1, { status: 'ended' })
  expect(getLastRoom()).toBeNull()
  advance(60000)
  expect(emit).toHaveBeenCalledTimes(2)
})

it('有人时定期复核不闪烁，最后一人离开后改用空房期限', () => {
  const { result, emit, reply } = setup()
  reply(0, available)
  advance(60000)
  expect(emit).toHaveBeenCalledTimes(2)
  expect(result.current.last).toEqual(expected)
  reply(1, { status: 'available', remainingMs: 2000 })
  advance(2000)
  expect(result.current.last).toBeNull()
  reply(2, { status: 'ended' })
  expect(getLastRoom()).toBeNull()
})

it('用户在复核期间手动移除记录，迟到的成功回包不能恢复入口或继续轮询', () => {
  const { result, emit, reply } = setup()
  reply(0, available)
  advance(60000)
  act(() => result.current.dismiss())
  reply(1, available)
  advance(60000)
  expect(result.current.last).toBeNull()
  expect(emit).toHaveBeenCalledTimes(2)
  expect(getRoomSession('ROOM1')).toEqual(session)
})

it('连接已换但页面尚未更新时，旧连接的结束回包不得删除记录', () => {
  const { result, socket, reply } = setup()
  socket.id = 'replacement'
  reply(0, { status: 'ended' })
  expect(getLastRoom()).toBe('ROOM1')
  expect(result.current.last).toBeNull()
  act(() => useAppStore.setState({ connected: false }))
  act(() => useAppStore.setState({ connected: true }))
  reply(1, available)
  expect(result.current.last).toEqual(expected)
})

it('同场次凭据已轮换但存储事件还未到达时，拒绝旧凭据的回包', () => {
  const { result, emit, reply } = setup()
  saveRoomSession('ROOM1', { ...session, resumeToken: 'replaced' })
  reply(0, { status: 'ended' })
  expect(getLastRoom()).toBe('ROOM1')
  fireEvent(window, new Event('storage'))
  expect(emit).toHaveBeenLastCalledWith(
    'check_room_resume',
    expect.objectContaining({ resumeToken: 'replaced' }),
    expect.any(Function),
  )
  reply(1, available)
  expect(result.current.last).toEqual(expected)
})

it('切到后台停止定时检查，重新可见时先验证，卸载后忽略迟到回包', () => {
  const { result, emit, reply, unmount } = setup()
  reply(0, available)
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  advance(120000)
  expect(emit).toHaveBeenCalledTimes(1)
  hidden.mockRestore()
  fireEvent(document, new Event('visibilitychange'))
  expect(result.current.last).toBeNull()
  unmount()
  reply(1, { status: 'ended' })
  expect(getLastRoom()).toBe('ROOM1')
  fireEvent(window, new Event('storage'))
  expect(emit).toHaveBeenCalledTimes(2)
})

it('邀请页不核对上次房间，离开首页再回来不会沿用之前的可回状态', () => {
  const { result, emit, reply, rerender } = setup(false)
  expect(emit).not.toHaveBeenCalled()
  rerender(true)
  reply(0, available)
  expect(result.current.last).toEqual(expected)
  rerender(false)
  advance(60000)
  expect(emit).toHaveBeenCalledTimes(1)
  rerender(true)
  expect(result.current.last).toBeNull()
  reply(1, { status: 'ended' })
  expect(getLastRoom()).toBeNull()
})

it('同一连接上旧核对晚于新核对返回，不能重新显示已无空位的房间', () => {
  const { result, reply } = setup()
  fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }))
  reply(1, { status: 'unavailable' })
  reply(0, available)
  expect(result.current.last).toBeNull()
  expect(getLastRoom()).toBe('ROOM1')
})
