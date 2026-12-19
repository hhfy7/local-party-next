import type { TransferView } from './TransferSession'

export const needsScreen = (view: TransferView) =>
  view.phase === 'transferring' && !view.recovery

function ended(status?: string) {
  if (status === '已生效') return '传输期间曾生效'
  if (status === '申请中') return '申请未完成'
  if (status === '页面在后台') return '结束时页面在后台'
  if (status === '等待传输恢复') return '结束时传输已中断'
  return status
}

async function release(lock: WakeLockSentinel) {
  try {
    if (!lock.released) await lock.release()
  } catch {
    // A platform refusal must never change the transfer result.
  }
}

// One room page shares one request across both streams. Serialize requests
// and releases so a late grant cannot outlive its own visibility cycle.
export class TransferWakeLock {
  private active = false
  private wanted = false
  private generation = 0
  private operation = Promise.resolve()
  private lock: WakeLockSentinel | undefined
  private status = ''

  constructor(private publish: (status: string) => void) {}

  update(view: TransferView, views: TransferView[]) {
    const running =
      needsScreen(view) ||
      views.some(item => item.id !== view.id && needsScreen(item))
    if (this.active !== running) {
      this.active = running
      if (running)
        document.addEventListener('visibilitychange', this.visibilityChanged)
      else
        document.removeEventListener('visibilitychange', this.visibilityChanged)
      this.sync()
    }
    if (needsScreen(view)) return this.status
    if (view.phase === 'transferring') return '等待传输恢复'
    return ended(views.find(item => item.id === view.id)?.wakeLock)
  }

  dispose() {
    this.active = false
    document.removeEventListener('visibilitychange', this.visibilityChanged)
    this.sync()
  }

  private visibilityChanged = () => {
    this.sync()
    this.publish(this.status)
  }

  private sync() {
    const wanted = this.active && !document.hidden
    if (this.wanted === wanted) {
      if (this.active && !wanted) this.status = '页面在后台'
      return
    }
    this.wanted = wanted
    const generation = ++this.generation
    this.status = wanted ? '申请中' : '页面在后台'
    this.operation = this.operation.then(async () => {
      if (wanted) {
        if (generation === this.generation) await this.request(generation)
      } else if (this.lock) {
        const lock = this.lock
        this.lock = undefined
        await release(lock)
      }
    })
  }

  private report(status: string) {
    this.status = status
    this.publish(status)
  }

  private async request(generation: number) {
    let lock: WakeLockSentinel
    try {
      if (!navigator.wakeLock?.request) return this.report('浏览器不支持')
      lock = await navigator.wakeLock.request('screen')
    } catch {
      if (generation === this.generation) this.report('系统未允许')
      return
    }
    if (generation !== this.generation || document.hidden) {
      await release(lock)
      return
    }
    if (lock.released) return this.report('系统已释放')
    this.lock = lock
    lock.addEventListener(
      'release',
      () => {
        if (this.lock !== lock || generation !== this.generation) return
        this.lock = undefined
        this.report('系统已释放')
      },
      { once: true },
    )
    this.report('已生效')
  }
}
