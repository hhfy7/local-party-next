// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Continuity, bufferedSeconds } from '../continuity'
import type { PlaybackSnapshot } from '@local-party/shared'

const beat: PlaybackSnapshot = {
  kind: 'heartbeat',
  sequence: 1,
  state: 'playing',
  sampledAt: 0,
  revision: 1,
  rate: 1,
  timestamp: 0,
  lastSeek: null,
}
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
function setup(rate = 1) {
  const video = {
    readyState: 4,
    paused: false,
    playbackRate: rate,
    currentTime: 10,
    buffered: { length: 1, start: () => 0, end: () => 400 },
  } as unknown as HTMLVideoElement
  const policy = new Continuity(video)
  policy.playing({ ...beat, kind: 'play', rate }, 10)
  return { video, policy }
}

it.each([1, 2])(
  '基础 %s 倍速，使用当前位置所在的缓冲区间与实际消耗时间',
  rate => {
    const { video } = setup(rate)
    vi.spyOn(video.buffered, 'end').mockReturnValue(16)
    expect(bufferedSeconds(video)).toBe(6 / rate)
    video.currentTime = 16
    expect(bufferedSeconds(video)).toBe(0)
  },
)
it.each([10, -10])(
  '模拟五分钟的 %s 秒偏差，平滑收敛，持续提示自动消失',
  difference => {
    const { video, policy } = setup()
    video.currentTime -= difference
    for (let seconds = 2; seconds <= 300; seconds += 2) {
      vi.advanceTimersByTime(2000)
      video.currentTime += video.playbackRate * 2
      const target = 10 + seconds
      const time = video.currentTime
      video.playbackRate = policy.playing(beat, target, true)
      expect(video.currentTime).toBe(time)
      if (seconds < 12) expect(policy.detail()).toBeUndefined()
      if (seconds === 12 && difference > 0)
        expect(policy.detail()).toEqual({ kind: 'behind', seconds: 10 })
      if (seconds === 60) expect(Math.abs(target - time)).toBeGreaterThan(7)
      if (seconds >= 260) {
        expect(policy.detail()).toBeUndefined()
        expect(Math.abs(target - time)).toBeLessThan(0.5)
      }
    }
  },
)
it('未校时时拒绝单次迟到或拥塞，下一组稳定样本仍可参与纠偏', () => {
  const { video, policy } = setup()
  vi.advanceTimersByTime(3800)
  video.currentTime = 13.8
  expect(policy.playing(beat, 12)).toBe(1)
  vi.advanceTimersByTime(200)
  video.currentTime = 14
  expect(policy.playing(beat, 14)).toBe(1)
  vi.advanceTimersByTime(2000)
  video.currentTime = 15
  expect(policy.playing(beat, 16)).toBe(1.04)
})
it('连续迟到改为确认进度，不能误报有人落后，收到新进度恢复', () => {
  const { policy } = setup()
  for (let i = 1; i <= 6; i++) {
    vi.advanceTimersByTime(2000)
    expect(policy.playing(beat, 20 + i * 2, false)).toBe(1)
  }
  expect(policy.detail()).toEqual({ kind: 'checking' })
  expect(policy.playing(beat, 22, true)).toBe(1.04)
  expect(policy.detail()).toBeUndefined()
})
it('可播余量不足不追赶，回升有滞回，重新缓冲后要先稳定', () => {
  const { video, policy } = setup()
  vi.advanceTimersByTime(2000)
  const sample = (ahead: number) => {
    vi.mocked(video.buffered.end).mockReturnValue(video.currentTime + ahead)
    video.playbackRate = policy.playing(beat, 15, true)
    return video.playbackRate
  }
  vi.spyOn(video.buffered, 'end')
  expect(sample(4.99)).toBe(1)
  expect(sample(5)).toBe(1.04)
  expect(sample(3)).toBe(1.04)
  expect(sample(1.99)).toBe(1)
  expect(sample(4)).toBe(1)
  policy.localWaiting(true)
  expect(sample(10)).toBe(1)
  policy.localWaiting(false)
  vi.advanceTimersByTime(1999)
  expect(sample(10)).toBe(1)
  vi.advanceTimersByTime(1)
  expect(sample(10)).toBe(1.04)
})

it('小抖动没有实际加速，下一次只有三秒余量时不能用维持调速的门槛', () => {
  const { video, policy } = setup()
  expect(policy.playing(beat, 10.07, true)).toBe(1)
  vi.spyOn(video.buffered, 'end').mockReturnValue(13)
  expect(policy.playing(beat, 11, true)).toBe(1)
})

it.each([1, 2])(
  '房主停顿，%s 倍速以累计媒体时间封顶，恢复需稳定且走近',
  rate => {
    const { video, policy } = setup(rate)
    const sample = { ...beat, rate }
    policy.freeze(10)
    for (let elapsed = 250; elapsed <= 12000 / rate; elapsed += 250) {
      vi.advanceTimersByTime(250)
      video.currentTime = 10 + (elapsed * rate) / 1000
      expect(policy.reachedLimit()).toBe(elapsed * rate === 12000)
      if (elapsed % 2000 === 0) policy.freeze(10)
    }
    expect(policy.detail()).toEqual({ kind: 'waitingForHost' })
    expect(policy.reachedLimit()).toBe(false)
    policy.playing(sample, 10, true)
    vi.advanceTimersByTime(2000)
    policy.playing(sample, 10 + 2 * rate, true)
    expect(policy.held).toBe(true)
    vi.advanceTimersByTime(9500 / rate - 2000)
    policy.playing(sample, 19.5, true)
    policy.freeze(19.5)
    policy.playing(sample, 19.5, true)
    vi.advanceTimersByTime(1999)
    policy.playing(sample, 19.5 + 1.999 * rate, true)
    expect(policy.held).toBe(true)
    vi.advanceTimersByTime(1)
    policy.playing(sample, 19.5 + 2 * rate, true)
    expect(policy.held).toBe(false)
    expect(video.currentTime).toBe(22)
  },
)

it('后台计时器没有执行，恢复后的首条新鲜观测不能把失联时间算成持续落后', () => {
  const { policy } = setup()
  policy.playing(beat, 18, true)
  vi.advanceTimersByTime(10000)
  expect(policy.detail()).toEqual({ kind: 'checking' })
  policy.playing(beat, 28, true)
  expect(policy.detail()).toBeUndefined()
})

it('心跳之间短暂缺数据也会打断四秒稳定期', () => {
  const { policy } = setup()
  for (let i = 0; i <= 5; i++) {
    if (i) vi.advanceTimersByTime(2000)
    policy.playing(beat, 18, true)
  }
  expect(policy.detail()?.kind).toBe('behind')
  const near = () => policy.playing(beat, 11, true)
  near()
  vi.advanceTimersByTime(2000)
  policy.localWaiting(true)
  vi.advanceTimersByTime(500)
  policy.localWaiting(false)
  near()
  vi.advanceTimersByTime(1500)
  near()
  expect(policy.detail()?.kind).toBe('behind')
  vi.advanceTimersByTime(2500)
  near()
  expect(policy.detail()).toBeUndefined()
})

it('落后提示必须连续满足条件，确认恢复也要持续四秒', () => {
  const { video, policy } = setup()
  const observe = (ms: number, gap: number) => {
    vi.advanceTimersByTime(ms)
    video.currentTime += ms / 1000
    policy.playing(beat, video.currentTime + gap, true)
    return policy.detail()
  }
  expect(observe(0, 8)).toBeUndefined()
  expect(observe(5000, 8)).toBeUndefined()
  expect(observe(4999, 7.99)).toBeUndefined()
  expect(observe(1, 8)).toBeUndefined()
  expect(observe(5000, 8)).toBeUndefined()
  expect(observe(4999, 8)).toBeUndefined()
  expect(observe(1, 8)).toEqual({ kind: 'behind', seconds: 8 })
  expect(observe(2000, 2)?.kind).toBe('behind')
  expect(observe(3999, 2)?.kind).toBe('behind')
  expect(observe(1, 2)).toBeUndefined()
})
