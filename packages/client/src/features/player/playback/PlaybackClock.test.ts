import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlaybackSnapshot } from '@local-party/shared'
import { PlaybackClock } from './PlaybackClock'

const snapshot: PlaybackSnapshot = {
  revision: 1,
  sequence: 3,
  lastSeek: null,
  kind: 'play',
  state: 'playing',
  timestamp: 2,
  rate: 2,
  sampledAt: 10000,
}
let clock: PlaybackClock
function probe(rtt = 150, server = 10000) {
  const socket = {
    connected: true,
    id: 'socket',
    timeout: vi.fn().mockReturnThis(),
    emitWithAck: vi.fn(
      () =>
        new Promise<number>(resolve => setTimeout(() => resolve(server), rtt)),
    ),
  }
  clock.start(socket as unknown as Parameters<PlaybackClock['start']>[0])
  return socket
}
beforeEach(() => {
  vi.useFakeTimers()
  clock = new PlaybackClock()
})
afterEach(() => {
  clock.stop()
  vi.useRealTimers()
})
describe('P1-10 播放采样时钟', () => {
  const command = () => clock.command(snapshot, 'heartbeat', 'playing', 2, 2)
  it('用往返中点校准，向服务端报告采样时间，暂停和等待不外推', async () => {
    probe()
    expect(command()).not.toHaveProperty('capturedAt')
    await vi.advanceTimersByTimeAsync(150)
    expect(command()).toMatchObject({ afterSequence: 3, capturedAt: 10075 })
    const received = performance.now()
    await vi.advanceTimersByTimeAsync(500)
    expect(clock.target(snapshot, received, 30)).toBeCloseTo(3.15)
    for (const state of ['waiting', 'paused', 'ended'] as const) {
      expect(clock.target({ ...snapshot, state }, received, 30)).toBe(2)
      expect(clock.command(snapshot, 'seek', state, 2, 2)).not.toHaveProperty(
        'capturedAt',
      )
    }
  })
  it('下行延迟恰好一秒仍补偿，过期或未来的快照只计本地经过的时间', async () => {
    probe(0, 10_000)
    await vi.advanceTimersByTimeAsync(0)
    const received = performance.now()
    vi.advanceTimersByTime(250)
    const target = (sampledAt: number) =>
      clock.target({ ...snapshot, sampledAt }, received, 30)
    // 从第 2 秒以 2 倍速播放，收到快照后本地又经过 250 ms。
    expect(target(9_000)).toBe(4.5)
    expect(target(8_999)).toBe(2.5)
    expect(target(10_000)).toBe(2.5)
    expect(target(10_001)).toBe(2.5)
  })
  it('晚到的旧请求和旧连接不能覆盖新采样', async () => {
    probe(500, 20000)
    probe(20, 30000)
    await vi.advanceTimersByTimeAsync(500)
    expect(command().capturedAt).toBe(30490)
    const stale = probe()
    stale.id = 'next'
    await vi.advanceTimersByTimeAsync(150)
    expect(command()).not.toHaveProperty('capturedAt')
  })
  it('P1-10 下一次探测仍在路上时，过期时钟不补偿上行和下行', async () => {
    const socket = probe(10)
    socket.emitWithAck.mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve(30000), 500)),
    )
    await vi.advanceTimersByTimeAsync(20020)
    expect(command()).not.toHaveProperty('capturedAt')
    const received = performance.now()
    expect(clock.target({ ...snapshot, sampledAt: 29900 }, received, 30)).toBe(
      2,
    )
    await vi.advanceTimersByTimeAsync(480)
    expect(command().capturedAt).toBe(30250)
  })
  it('抖动时保留更短的近时采样，过期后换用新值，探测超时撤销估计', async () => {
    const socket = probe(10, 10000)
    socket.emitWithAck.mockImplementationOnce(
      () => new Promise(resolve => setTimeout(() => resolve(20500), 500)),
    )
    await vi.advanceTimersByTimeAsync(10500)
    expect(command().capturedAt).toBe(20495)
    socket.emitWithAck.mockImplementationOnce(
      () => new Promise(resolve => setTimeout(() => resolve(30050), 50)),
    )
    await vi.advanceTimersByTimeAsync(9550)
    expect(command().capturedAt).toBe(30075)
    socket.emitWithAck.mockRejectedValueOnce(new Error('timeout'))
    await vi.advanceTimersByTimeAsync(10000)
    expect(command()).not.toHaveProperty('capturedAt')
  })
})

it.each([1, 2])(
  '哔哩哔哩 %s 倍速只使用新鲜下行观测，校时过期回到未知',
  async rate => {
    probe(0)
    await vi.advanceTimersByTimeAsync(0)
    const at = performance.now()
    for (const age of [0, 999, 1000, 1001, 1500, 1501, 1800, -101]) {
      const s = { ...snapshot, rate, sampledAt: 10000 - age }
      expect(clock.timely(s, at)).toBe(age >= -100 && age <= 1000)
    }
    vi.advanceTimersByTime(20000)
    expect(clock.timely(snapshot, at)).toBeUndefined()
  },
)
