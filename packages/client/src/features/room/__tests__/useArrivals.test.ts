import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { User } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { useArrivals } from '../useArrivals'

const me: User = {
  id: 'self',
  roomId: 'room',
  username: '放映员',
  clientId: 'stable',
}
const guest: User = { ...me, id: 'guest', clientId: 'new', username: '来宾' }
const third: User = { ...guest, id: 'third', clientId: 'third' }

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({
    socket: { id: me.id, connected: true } as AppState['socket'],
    currentUser: me,
    instanceId: 'one',
    requestId: 'first',
    users: [me],
    connected: true,
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
function update(state: Partial<AppState>) {
  act(() => useAppStore.setState(state))
}

it('初始名单不入场，确认入房后只出现一次，改名、同人换连接不重播', () => {
  const { result } = renderHook(useArrivals)
  expect(result.current).toEqual([])
  update({ users: [me, { ...guest, awaitingReceipt: true }] })
  expect(result.current).toEqual([])
  update({ users: [me, guest] })
  expect(result.current).toEqual([guest])
  update({ users: [me] })
  expect(result.current).toEqual([])
  update({ users: [me, { ...guest, id: 'replacement', username: '新昵称' }] })
  expect(result.current).toEqual([])
  update({ users: [me, third] })
  expect(result.current).toEqual([third])
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(result.current).toEqual([])
  update({ users: [me, { ...third, username: '再改名' }] })
  expect(result.current).toEqual([])
})

it('重连快照、后台更新不会补播，离线前的提示立即撤下', () => {
  const { result } = renderHook(useArrivals)
  update({ users: [me, guest, third] })
  expect(result.current).toEqual([guest, third])
  update({ connected: false })
  expect(result.current).toEqual([])
  const friend = { ...third, id: 'latest', clientId: 'latest' }
  update({ connected: true, requestId: 'new', users: [me, friend] })
  expect(result.current).toEqual([])
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const other = { ...third, id: 'other', clientId: 'other' }
  update({ users: [me, friend, other] })
  hidden.mockReturnValue(false)
  update({ users: [me, friend, { ...other }] })
  expect(result.current).toEqual([])
})

it('反馈期间播放变化保留同一提示，更名和离开撤下旧称呼', () => {
  const { result } = renderHook(useArrivals)
  update({ users: [me, guest] })
  const first = result.current
  update({ users: [me, { ...guest, playbackStatus: 'ready' }] })
  expect(result.current).toBe(first)
  update({ users: [me, { ...guest, username: '改名' }] })
  expect(result.current).toEqual([])
  update({ users: [me, guest, third] })
  expect(result.current).toEqual([third])
  update({ users: [me, guest] })
  expect(result.current).toEqual([])
})

it('短时连续确认合为一组，更晚的朋友单独提示，离开的席位不计入新一组', () => {
  const { result } = renderHook(useArrivals)
  const fourth = { ...guest, id: 'fourth', clientId: 'fourth' }
  const fifth = { ...guest, id: 'fifth', clientId: 'fifth' }
  update({ users: [me, guest] })
  act(() => {
    vi.advanceTimersByTime(300)
  })
  update({ users: [me, guest, third] })
  expect(result.current).toEqual([guest, third])
  act(() => {
    vi.advanceTimersByTime(950)
  })
  update({ users: [me, guest, third, fourth] })
  expect(result.current).toEqual([fourth])
  update({ users: [me, guest, third, fifth] })
  expect(result.current).toEqual([fifth])
})
