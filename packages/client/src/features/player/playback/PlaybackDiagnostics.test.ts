import { afterEach, expect, it, vi } from 'vitest'
import { report } from '@/features/room/diagnostics'
import { PlaybackDiagnostics } from './PlaybackDiagnostics'
import type { PlaybackSnapshot } from '@local-party/shared'

vi.mock('@/features/room/diagnostics', () => ({ report: vi.fn() }))
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})
const snapshot: PlaybackSnapshot = {
  state: 'playing',
  kind: 'heartbeat',
  timestamp: 0,
  revision: 1,
  sequence: 1,
  lastSeek: null,
  rate: 1,
  sampledAt: 0,
}
it('初次加载、等待房主、临时暂停和跳转不报缓冲，持续本机等待后才上报', () => {
  vi.useFakeTimers()
  const video = { paused: false, seeking: false, readyState: 2 }
  const d = new PlaybackDiagnostics(video as HTMLVideoElement)
  const wait = () => d.observe('room', 'waiting', snapshot, true)
  wait()
  vi.advanceTimersByTime(4000)
  wait()
  d.playing()
  d.observe('room', 'paused', snapshot, true)
  d.observe('room', 'waiting', { ...snapshot, state: 'waiting' }, true)
  video.seeking = true
  wait()
  vi.advanceTimersByTime(3000)
  video.seeking = false
  wait()
  vi.advanceTimersByTime(1999)
  wait()
  expect(report).not.toHaveBeenCalledWith(
    expect.objectContaining({ issue: 'buffering' }),
    1,
  )
  vi.advanceTimersByTime(1)
  wait()
  expect(report).toHaveBeenLastCalledWith(
    { kind: 'player', playing: false, issue: 'buffering' },
    1,
  )
  video.readyState = 4
  d.playing()
  d.observe('room', 'following', snapshot, false)
  expect(report).toHaveBeenLastCalledWith(
    { kind: 'player', playing: true, issue: null },
    1,
  )
})
it('正常跟随每 30 秒补报，重复纠偏触发漂移，追赶清除判断依据', () => {
  vi.useFakeTimers()
  const d = new PlaybackDiagnostics({
    paused: false,
    readyState: 4,
  } as HTMLVideoElement)
  const play = () => d.observe('room', 'following', snapshot, false)
  play()
  vi.advanceTimersByTime(29999)
  play()
  expect(report).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1)
  play()
  expect(report).toHaveBeenCalledTimes(2)
  d.correct()
  d.correct()
  d.correct()
  play()
  expect(report).toHaveBeenLastCalledWith(
    expect.objectContaining({ issue: 'drift' }),
    1,
  )
  d.resetCorrections()
  play()
  expect(report).toHaveBeenLastCalledWith(
    expect.objectContaining({ issue: null }),
    1,
  )
})

it('跟随采样只发送取整位置与相对偏差档，临时暂停不带位置', () => {
  const d = new PlaybackDiagnostics({
    currentTime: 12.8,
    paused: false,
    readyState: 4,
  } as HTMLVideoElement)
  d.observe('r', 'following', snapshot, false, 16)
  expect(report).toHaveBeenLastCalledWith(
    {
      kind: 'player',
      playing: true,
      issue: null,
      sample: { position: 15, sequence: 1, offset: -2 },
    },
    1,
  )
  d.observe('r', 'paused', snapshot, false, 16)
  expect(report).toHaveBeenLastCalledWith(
    { kind: 'player', playing: false, issue: null },
    1,
  )
})
