import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyMedia, type PlaybackSnapshot } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ConnectionNotice } from '../PlaybackRecovery'
import { joinedRoom, recoveryReason } from '../playback/recovery'
import { FollowerPlayback } from '../playback/FollowerPlayback'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
it('新连接还没有本场入房回执时，只能等待连接，超时后才允许重试', () => {
  const retry = vi.fn()
  const user = { id: 'old', clientId: 'A', roomId: 'ABCDE', username: '甲' }
  useAppStore.setState({
    connected: true,
    currentUser: user,
    socket: { id: 'new' } as NonNullable<
      ReturnType<typeof useAppStore.getState>['socket']
    >,
    retryRecovery: retry,
  })
  expect(joinedRoom(useAppStore.getState())).toBe(false)
  render(<ConnectionNotice />)
  expect(screen.getByRole('status')).toHaveTextContent('正在重新连接房间')
  expect(screen.queryByRole('button')).toBeNull()
  act(() => useAppStore.setState({ recoveryTimeout: true }))
  fireEvent.click(screen.getByRole('button', { name: '重新连接' }))
  expect(retry).toHaveBeenCalledOnce()
})
it('根据当前状态重新选一步，主动暂停或等待不触发重新跟随', () => {
  expect(recoveryReason(false, 'failed', false, 'blocked', true)).toBe(
    'connection',
  )
  expect(recoveryReason(true, 'refreshing', false, 'blocked', true)).toBe(
    'refreshing',
  )
  expect(recoveryReason(true, 'failed', false, 'blocked', false)).toBe('failed')
  expect(recoveryReason(true, null, true, 'blocked', false)).toBe('format')
  expect(recoveryReason(true, null, false, 'blocked', true)).toBe('blocked')
  expect(recoveryReason(true, null, false, 'following', true)).toBe('drift')
  for (const state of ['waiting', 'unmatched', 'paused', 'following'] as const)
    expect(
      recoveryReason(true, null, false, state, state !== 'following'),
    ).toBeNull()
})
const frame = (sequence: number): PlaybackSnapshot => ({
  kind: 'heartbeat',
  state: 'playing',
  revision: 1,
  rate: 1,
  sequence,
  lastSeek: null,
  sampledAt: 0,
  timestamp: 30,
})
function local() {
  const video = document.createElement('video')
  Object.defineProperties(video, {
    paused: { value: false, configurable: true },
    duration: { value: 100 },
    readyState: { value: 4 },
  })
  const follower = new FollowerPlayback(video, vi.fn(), vi.fn())
  const tick = (n: number, t = 0) => {
    video.currentTime = t
    follower.sync({ ...emptyMedia(1), playback: frame(n) }, true, 30)
  }
  tick(1, 30)
  return { video, follower, tick }
}
it('大幅偏移要连续自动定位仍失败才提示，跟上后撤下，主动暂停立即清除', () => {
  const { video, follower, tick } = local()
  tick(2)
  tick(3)
  expect(follower.interrupted).toBe(false)
  tick(4)
  expect(follower.interrupted).toBe(true)
  follower.catchUp(frame(4), 30)
  expect(follower.interrupted).toBe(true)
  tick(5, 30)
  expect(follower.interrupted).toBe(false)
  tick(6)
  tick(7)
  tick(8)
  expect(follower.interrupted).toBe(true)
  Object.defineProperty(video, 'paused', { value: true })
  follower.onPause()
  tick(9)
  expect(follower.state).toBe('paused')
  expect(follower.interrupted).toBe(false)
})
it('授权仍在处理时不重复播放，拒绝后仍可重试，暂停的房间只恢复跟随', async () => {
  const { video, follower } = local()
  Object.defineProperty(video, 'paused', { value: true })
  video.muted = true
  const play = vi
    .fn()
    .mockRejectedValue(new DOMException('Policy', 'NotAllowedError'))
  Object.defineProperty(video, 'play', { value: play })
  follower.catchUp(frame(2), 30)
  follower.catchUp(frame(2), 30)
  expect(play).toHaveBeenCalledOnce()
  await Promise.resolve()
  expect(follower.state).toBe('blocked')
  const paused = { ...frame(3), kind: 'pause', state: 'paused' } as const
  follower.sync({ ...emptyMedia(1), playback: paused }, true, 30)
  expect(follower.state).toBe('blocked')
  follower.catchUp(paused, 30)
  expect(follower.state).toBe('following')
  expect(play).toHaveBeenCalledOnce()
  expect(video.muted).toBe(true)
})
