import { formatFileSize } from '@/utils/fileHelpers'
import type { FileReceiver } from './FileReceiver'
import type { FileSender } from './FileSender'

// One clock per stream. Split an ongoing read or write at the sample boundary.
const durations = () => ({ read: 0, queue: 0, ack: 0, both: 0, write: 0 })

export class TransferActivity {
  private totals = durations()
  private current: keyof ReturnType<typeof durations> | undefined
  private since = 0

  set(activity?: keyof typeof this.totals) {
    if (activity === this.current) return
    this.account(performance.now())
    this.current = activity
  }

  private account(now: number) {
    if (this.current) this.totals[this.current] += now - this.since
    this.since = now
  }

  take(now: number) {
    this.account(now)
    const result = this.totals
    this.totals = durations()
    return result
  }
}

export const SAMPLE_PERIOD = 10_000
const STALE_AFTER = 15_000
type Stream =
  | Pick<FileSender, 'activity' | 'bytesQueued' | 'bytesAcknowledged'>
  | Pick<
      FileReceiver,
      'activity' | 'bytesQueued' | 'bytesReceived' | 'takePeakBacklog'
    >

const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' 秒'
const labels = {
  hidden: '切到后台',
  visible: '回到前台',
  offline: '本机房间断线',
  peerOffline: '对端房间断线',
  rejoined: '房间重入',
  recovering: '恢复直连中',
  recovered: '直连恢复',
  closed: '文件通道关闭',
  end: '结束传输阶段',
}

// Only the local card sees these observations. No extra traffic, peer claims
// or persistent identifiers. Keep two adjacent intervals to compare backlog.
export class TransferSamples {
  private readonly started = performance.now()
  private from = this.started
  private queued = 0
  private bytes = 0
  private interruptedAt: number | undefined
  private awaitingProgress = false
  private intervals: string[] = []
  private events: string[] = []
  private rateAt = this.started
  private rateBytes = 0
  speed: number | undefined
  details: string | undefined

  constructor(private stream: Stream) {
    this.bytes = this.rateBytes = this.confirmed
    this.queued = stream.bytesQueued
  }

  private get confirmed() {
    return 'bytesReceived' in this.stream
      ? this.stream.bytesReceived
      : this.stream.bytesAcknowledged
  }

  private event(label: string, now: number) {
    this.events.push(`+${seconds(now - this.started)} ${label}`)
    if (this.events.length > 8) this.events.shift()
  }

  private render() {
    this.details = [...this.intervals, ...this.events].join('\n') || undefined
  }

  private resetSpeed(now: number) {
    this.speed = undefined
    this.rateBytes = this.confirmed
    this.rateAt = now
  }

  progress() {
    const now = performance.now()
    if (this.interruptedAt !== undefined) return
    if (now - this.from > STALE_AFTER) this.sample()
    if (this.awaitingProgress && this.confirmed > this.bytes) {
      this.awaitingProgress = false
      this.event('bytesReceived' in this.stream ? '恢复写入' : '恢复确认', now)
      this.render()
    }
    const elapsed = now - this.rateAt
    if (elapsed > STALE_AFTER) this.resetSpeed(now)
    else if (elapsed > 50 && this.confirmed > this.rateBytes) {
      const rate = ((this.confirmed - this.rateBytes) * 1000) / elapsed
      this.speed = this.speed ? this.speed * 0.65 + rate * 0.35 : rate
      this.rateAt = now
      this.rateBytes = this.confirmed
    }
  }

  // Foreground, signaling and ICE transitions start independent samples.
  // Writes or acknowledgements already in flight can still finish during a pause.
  sample(event?: keyof typeof labels) {
    const now = performance.now()
    const elapsed = now - this.from
    const { read, queue, ack, both, write } = this.stream.activity.take(now)
    const confirmed = this.confirmed
    const queued = this.stream.bytesQueued
    const peak =
      'bytesReceived' in this.stream ? this.stream.takePeakBacklog() : 0
    const delta = confirmed - this.bytes
    const stale = elapsed > STALE_AFTER
    if (stale) {
      this.event('采样间隔过长，期间状态未知', now)
    } else if (this.interruptedAt !== undefined) {
      if (delta > 0)
        this.event(
          '中断期间新增' +
            ('bytesReceived' in this.stream ? '写入 ' : '确认 ') +
            formatFileSize(delta),
          now,
        )
    } else if (
      elapsed > 0 &&
      (elapsed >= 1 || delta > 0 || queued > this.queued)
    ) {
      const rate = (delta * 1000) / elapsed
      const speed = rate > 0 && rate < 1 ? '小于 1 B' : formatFileSize(rate)
      const span = `+${seconds(this.from - this.started)} 起，${seconds(elapsed)}`
      const summary =
        'bytesReceived' in this.stream
          ? `接收端 · 到达 ${formatFileSize(queued - this.queued)} · 写入 ${formatFileSize(delta)}（${speed}/s）\n写入耗时 ${Math.round(write)} ms · 积压 ${formatFileSize(this.queued - this.bytes)} → ${formatFileSize(queued - confirmed)}，峰值 ${formatFileSize(peak)}`
          : `发送端 · 新增确认 ${formatFileSize(delta)}（${speed}/s）\n读取 ${Math.round(read)} ms · 队列满 ${Math.round(queue)} ms · 等确认 ${Math.round(ack)} ms · 两者都满 ${Math.round(both)} ms`
      this.intervals.push(`${span}\n${summary}`)
      if (this.intervals.length > 2) this.intervals.shift()
    }
    if (event) this.event(labels[event], now)
    const resumed = event === 'rejoined' || event === 'recovered'
    if (
      event === 'offline' ||
      event === 'peerOffline' ||
      event === 'recovering'
    )
      this.interruptedAt ??= now
    else if ((resumed || event === 'end') && this.interruptedAt !== undefined) {
      this.event('中断 ' + seconds(now - this.interruptedAt), now)
      this.interruptedAt = undefined
    }
    if (event || stale) {
      this.resetSpeed(now)
      this.awaitingProgress = resumed || event === 'visible' || stale
    }
    this.from = now
    this.bytes = confirmed
    this.queued = queued
    this.render()
  }
}
