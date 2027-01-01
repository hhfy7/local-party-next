// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PlaybackSnapshot } from '@local-party/shared'
import { correction, targetTime } from '../syncPolicy'

describe('播放进度外推', () => {
  const snapshot: PlaybackSnapshot = {
    kind: 'play',
    state: 'playing',
    timestamp: 4,
    rate: 2,
    revision: 1,
    sequence: 1,
    lastSeek: null,
    sampledAt: 10000,
  }

  it('按基础倍速计入下行延迟，片长未知仍能推进，时钟倒退不回拨', () => {
    expect(targetTime({ ...snapshot, rate: 1 }, 1000, 1800, 200, 100)).toBe(5)
    expect(targetTime(snapshot, 1000, 1800, 200, NaN)).toBe(6)
    expect(targetTime(snapshot, 1000, 1800, 200, 5.5)).toBe(5.5)
    expect(targetTime(snapshot, 1000, 700, 200, Infinity)).toBe(4)
  })

  it('暂停、缓冲和结束时都停在快照位置', () => {
    for (const state of ['paused', 'waiting', 'ended'] as const) {
      expect(targetTime({ ...snapshot, state }, 1000, 1800, 200, 100)).toBe(4)
    }
  })
})

describe('播放纠偏', () => {
  it.each([
    ['startup', 250],
    ['steady', 1500],
    ['adjusting', 1500],
  ] as const)('%s 时领先或落后超过 %d ms 才跳转', (phase, limit) => {
    for (const gap of [(limit - 1) / 1000, limit / 1000]) {
      expect(correction(0, gap, 1, phase)).toEqual({ type: 'rate', rate: 1.04 })
      expect(correction(gap, 0, 1, phase)).toEqual({ type: 'rate', rate: 0.96 })
    }
    const over = (limit + 1) / 1000
    expect(correction(0, over, 1, phase)).toEqual({ type: 'seek', time: over })
    expect(correction(over, 0, 1, phase)).toEqual({ type: 'seek', time: 0 })
  })

  it('稳态不足 200 ms 保持原速，达到门槛后双向最多偏离基础倍速 4%', () => {
    expect(correction(10, 10.1)).toEqual({ type: 'rate', rate: 1 })
    expect(correction(10, 9.3)).toEqual({ type: 'rate', rate: 0.96 })
    expect(correction(0.199, 0, 2)).toEqual({ type: 'rate', rate: 2 })
    expect(correction(0, 0.199, 2)).toEqual({ type: 'rate', rate: 2 })
    for (const gap of [0.2, 0.201]) {
      expect(correction(0, gap, 2)).toEqual({ type: 'rate', rate: 2.08 })
      expect(correction(gap, 0, 2)).toEqual({ type: 'rate', rate: 1.92 })
    }
  })

  it('大幅漂移时跳到目标时刻', () => {
    expect(correction(10, 20)).toEqual({ type: 'seek', time: 20 })
    expect(correction(20, 10)).toEqual({ type: 'seek', time: 10 })
  })

  it.each(['startup', 'adjusting'] as const)(
    '%s 按一个心跳纠正偏差，小于 50 ms 才恢复基础倍速',
    phase => {
      for (const [gap, delta] of [
        [0.049, 0],
        [0.05, 0.025],
        [0.051, 0.0255],
        [0.1, 0.05],
      ] as const) {
        expect(correction(0, gap, 2, phase)).toEqual({
          type: 'rate',
          rate: 2 + delta,
        })
        expect(correction(gap, 0, 2, phase)).toEqual({
          type: 'rate',
          rate: 2 - delta,
        })
      }
    },
  )
})
