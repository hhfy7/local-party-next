import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { User } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { useArrivals } from '../useArrivals'

const me: User = {
  id: 'self',
  roomId: 'room',
  username: '放映员',
  alias: 'A',
  clientId: 'stable',
}
const guest: User = {
  ...me,
  id: 'guest',
  alias: 'B',
  clientId: 'new',
  username: '来宾',
}
const third: User = { ...guest, id: 'third', alias: 'C', clientId: 'third' }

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
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, { ...guest, awaitingReceipt: true }] })
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, guest] })
  expect(result.current.arrivals).toEqual([guest])
  update({ users: [me] })
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, { ...guest, id: 'replacement', username: '新昵称' }] })
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, third] })
  expect(result.current.arrivals).toEqual([third])
  act(() => {
    vi.advanceTimersByTime(3000)
  })
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, { ...third, username: '再改名' }] })
  expect(result.current.arrivals).toEqual([])
})

it('重连快照、后台更新不会补播，离线前的提示立即撤下', () => {
  const { result } = renderHook(useArrivals)
  update({ users: [me, guest, third] })
  expect(result.current.arrivals).toEqual([guest, third])
  update({ connected: false })
  expect(result.current.arrivals).toEqual([])
  const friend = { ...third, id: 'latest', clientId: 'latest' }
  update({ connected: true, requestId: 'new', users: [me, friend] })
  expect(result.current.arrivals).toEqual([])
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const other = { ...third, id: 'other', clientId: 'other' }
  update({ users: [me, friend, other] })
  hidden.mockReturnValue(false)
  update({ users: [me, friend, { ...other }] })
  expect(result.current.arrivals).toEqual([])
})

it('反馈期间播放变化保留同一提示，更名和离开撤下旧称呼', () => {
  const { result } = renderHook(useArrivals)
  update({ users: [me, guest] })
  const first = result.current.arrivals
  update({ users: [me, { ...guest, playbackStatus: 'ready' }] })
  expect(result.current.arrivals).toBe(first)
  update({ users: [me, { ...guest, username: '改名' }] })
  expect(result.current.arrivals).toEqual([])
  update({ users: [me, guest, third] })
  expect(result.current.arrivals).toEqual([third])
  update({ users: [me, guest] })
  expect(result.current.arrivals).toEqual([])
})

it('短时连续确认合为一组，更晚的朋友单独提示，离开的席位不计入新一组', () => {
  const { result } = renderHook(useArrivals)
  const fourth = { ...guest, id: 'fourth', alias: 'C', clientId: 'fourth' }
  const fifth = { ...guest, id: 'fifth', alias: 'C', clientId: 'fifth' }
  update({ users: [me, guest] })
  act(() => {
    vi.advanceTimersByTime(300)
  })
  update({ users: [me, guest, third] })
  expect(result.current.arrivals).toEqual([guest, third])
  act(() => {
    vi.advanceTimersByTime(950)
  })
  update({ users: [me, guest, third, fourth] })
  expect(result.current.arrivals).toEqual([fourth])
  update({ users: [me, guest, third, fifth] })
  expect(result.current.arrivals).toEqual([fifth])
})

it('日夜两景采用同一份确认名单，重复连接、待确认和提示超时不改变同伴数', () => {
  const { result } = renderHook(useArrivals)
  expect(result.current.count).toBe(0)
  update({
    users: [me, { ...me, id: 'old' }, { ...guest, awaitingReceipt: true }],
  })
  expect(result.current.count).toBe(0)
  update({ users: [me, guest, third, { ...guest, id: 'replacing' }] })
  expect(result.current.count).toBe(2)
  act(() => {
    vi.advanceTimersByTime(2400)
  })
  expect(result.current).toEqual({ count: 2, arrivals: [] })
  update({ users: [me, third] })
  expect(result.current.count).toBe(1)
  update({ requestId: 'back', users: [me, guest, third] })
  expect(result.current).toEqual({ count: 2, arrivals: [] })
})
