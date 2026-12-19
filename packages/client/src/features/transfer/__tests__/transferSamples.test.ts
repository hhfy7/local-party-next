import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TransferActivity, TransferSamples } from '../transferSamples'

const MiB = 1024 ** 2
function sender() {
  const source = {
    activity: new TransferActivity(),
    bytesQueued: 4 * MiB,
    bytesAcknowledged: 0,
  }
  return { source, samples: new TransferSamples(source) }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('双路统计独立。只按确认增量计速，各种等待互斥，发完后的收尾不算等待', () => {
  const stalled = sender()
  const moving = sender()
  stalled.source.activity.set('ack')
  const { source, samples } = moving
  source.activity.set('read')
  vi.advanceTimersByTime(1000)
  source.activity.set('queue')
  vi.advanceTimersByTime(2000)
  source.activity.set('both')
  vi.advanceTimersByTime(3000)
  source.activity.set('ack')
  vi.advanceTimersByTime(500)
  source.activity.set()
  source.bytesQueued = 12 * MiB
  source.bytesAcknowledged = 10 * MiB
  vi.advanceTimersByTime(3500)
  stalled.samples.sample()
  samples.sample()
  expect(stalled.samples.details).toContain('新增确认 0 B（0 B/s）')
  expect(stalled.samples.details).toContain('等确认 10000 ms')
  expect(stalled.samples.details).not.toContain('接收端')
  expect(samples.details).toContain('新增确认 10 MB（1 MB/s）')
  expect(samples.details).toContain(
    '读取 1000 ms · 队列满 2000 ms · 等确认 500 ms · 两者都满 3000 ms',
  )
})

it('采样回调缺失时标为未知，丢弃旧速度，重新观测后不摊入冻结期间的字节', () => {
  const { source, samples } = sender()
  source.activity.set('read')
  vi.advanceTimersByTime(1000)
  source.bytesAcknowledged = MiB
  samples.progress()
  expect(samples.speed).toBe(MiB)
  vi.advanceTimersByTime(20_000)
  source.bytesAcknowledged += MiB
  samples.progress()
  expect(samples.details).toContain('期间状态未知')
  expect(samples.speed).toBeUndefined()
  vi.advanceTimersByTime(500)
  source.bytesAcknowledged += MiB
  samples.progress()
  samples.sample()
  expect(samples.speed).toBe(2 * MiB)
  expect(samples.details).toContain('读取 500 ms')
  expect(samples.details).toContain('新增确认 1 MB（2 MB/s）')
})

it('重入期间有在途确认也只记中断时长，恢复后从当前确认值开始', () => {
  const { source, samples } = sender()
  source.activity.set('ack')
  vi.advanceTimersByTime(500)
  samples.sample('peerOffline')
  vi.advanceTimersByTime(4000)
  source.bytesAcknowledged = MiB
  samples.progress()
  samples.sample('rejoined')
  expect(samples.speed).toBeUndefined()
  vi.advanceTimersByTime(1500)
  source.bytesAcknowledged = 2 * MiB
  samples.progress()
  samples.sample()
  expect(samples.details).toContain('等确认 500 ms')
  expect(samples.details).toContain('等确认 1500 ms')
  expect(samples.details).toMatch(
    /房间断线[\s\S]*房间重入[\s\S]*中断 4.00 秒[\s\S]*恢复确认/,
  )
  expect(samples.details).toContain('新增确认 1 MB')
})
