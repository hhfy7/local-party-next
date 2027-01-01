// @vitest-environment node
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

it('不足一毫秒的空采样不显示零速，只有入队时保留实际到达量', () => {
  const receiver = {
    activity: new TransferActivity(),
    bytesQueued: 0,
    bytesReceived: 0,
    takePeakBacklog: () => 1,
  }
  const samples = new TransferSamples(receiver)
  vi.advanceTimersByTime(0.25)
  samples.sample()
  expect(samples.details).toBeUndefined()
  receiver.bytesQueued = 1
  vi.advanceTimersByTime(0.25)
  samples.sample()
  expect(samples.details).toContain('到达 1 B · 写入 0 B')
  expect(samples.speed).toBeUndefined()
})

it('传输降速时平滑更新，频繁切回前台后只用新的确认计算速度', () => {
  const { source, samples } = sender()
  const confirm = (bytes: number) => {
    vi.advanceTimersByTime(1000)
    source.bytesAcknowledged += bytes
    samples.progress()
  }
  confirm(1000)
  confirm(100)
  expect(samples.speed).toBeCloseTo(685)
  for (let i = 0; i < 5; i++) {
    samples.sample('hidden')
    vi.advanceTimersByTime(2000)
    samples.sample('visible')
  }
  expect(samples.details?.match(/切到后台|回到前台/g)).toHaveLength(8)
  expect(samples.speed).toBeUndefined()
  confirm(10)
  expect(samples.speed).toBe(10)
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

it('直连恢复后只到达未写入不算恢复，极慢写入也与零速分开显示', () => {
  const receiver = {
    activity: new TransferActivity(),
    bytesQueued: MiB,
    bytesReceived: 0,
    takePeakBacklog: () => MiB,
  }
  const samples = new TransferSamples(receiver)
  samples.sample('recovering')
  vi.advanceTimersByTime(3000)
  receiver.bytesReceived = MiB
  samples.sample('recovered')
  expect(samples.details).toContain('中断期间新增写入 1 MB')
  vi.advanceTimersByTime(5000)
  receiver.bytesQueued += MiB
  samples.progress()
  expect(samples.details).not.toContain('恢复写入')
  expect(samples.speed).toBeUndefined()
  vi.advanceTimersByTime(5000)
  receiver.bytesReceived++
  samples.progress()
  samples.sample()
  expect(samples.speed).toBeCloseTo(0.1)
  expect(samples.details).toContain('恢复写入')
  expect(samples.details).toContain('写入 1 B（小于 1 B/s）')
})
