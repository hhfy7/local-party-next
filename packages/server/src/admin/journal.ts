import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { CloseRecord, HistoryPage } from '@local-party/shared'
import type { Change, Filters, Request } from './messages'

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}
const capacity = 1024
export class Journal {
  private worker: Worker
  private serial = 0
  private waiting = new Map<number, Pending>()
  private backlog: Change[][] = []
  private failed = false
  private dead = false
  private retrying = false
  private timer?: NodeJS.Timeout
  private purge?: NodeJS.Timeout
  get writable() {
    return !this.failed && !this.dead
  }

  constructor(filename: string) {
    const source = __filename.endsWith('.ts')
    // The production bundle dispatches its own worker entry point.
    const path = join(__dirname, 'worker.ts')
    this.worker = new Worker(
      source
        ? `require(${JSON.stringify(require.resolve('tsx/cjs'))});require(${JSON.stringify(path)}).runWorker()`
        : __filename,
      { eval: source, workerData: filename },
    )
    this.worker.on('message', ({ id, value, error }) => {
      const pending = this.waiting.get(id)
      if (!pending) return
      this.waiting.delete(id)
      if (error) pending.reject(new Error(error))
      else pending.resolve(value)
    })
    const stop = (error: Error) => {
      this.dead = true
      for (const item of this.waiting.values()) item.reject(error)
      this.waiting.clear()
    }
    this.worker.on('error', stop)
    this.worker.on('exit', () => stop(new Error('记录服务已退出')))
  }
  private async request<T = void>(request: Request): Promise<T> {
    if (this.dead || this.waiting.size >= capacity)
      throw Error('记录服务不可用')
    const id = ++this.serial
    try {
      return await new Promise<T>((resolve, reject) => {
        this.waiting.set(id, { resolve: value => resolve(value as T), reject })
        this.worker.postMessage({ id, request })
      })
    } catch (error) {
      this.waiting.delete(id)
      this.failed = true
      throw error
    }
  }
  async start() {
    try {
      await this.request({ kind: 'start' })
    } catch (error) {
      await this.worker.terminate()
      throw error
    }
    this.timer = setInterval(() => void this.retry(), 3000)
    this.purge = setInterval(
      () => void this.request({ kind: 'cleanup' }).catch(() => {}),
      3600000,
    )
  }
  async close() {
    clearInterval(this.timer)
    clearInterval(this.purge)
    if (this.failed) await this.retry()
    try {
      await this.request({ kind: 'stop' })
    } finally {
      await this.worker.terminate()
    }
  }
  create(change: Change) {
    if (!this.writable) return Promise.reject(Error('数据库不可写'))
    return this.request({ kind: 'create', change })
  }
  intent(record: CloseRecord) {
    if (!this.writable) return Promise.reject(Error('数据库不可写'))
    return this.request<CloseRecord | undefined>({ kind: 'intent', record })
  }
  lookup(operation: string) {
    return this.request<CloseRecord | undefined>({ kind: 'lookup', operation })
  }
  history(filters: Filters) {
    return this.request<HistoryPage>({ kind: 'history', filters })
  }

  async save(changes: Change[]) {
    if (this.writable) {
      try {
        await this.request({ kind: 'save', changes })
        return true
      } catch {
        this.failed = true
      }
    }
    for (const c of changes) c.session.gap = 1
    // Keep terminal changes in preference to intermediate observations.
    if (this.backlog.length >= capacity) {
      const index = this.backlog.findIndex(batch =>
        batch.every(c => !c.operation && !c.session.reason && !c.task),
      )
      if (index < 0 && !changes.some(c => c.operation || c.session.reason))
        return false
      this.backlog.splice(Math.max(0, index), 1)
    }
    this.backlog.push(changes)
    return false
  }
  async retry() {
    if (!this.failed || this.dead || this.retrying) return
    this.retrying = true
    try {
      await this.request({ kind: 'probe' })
      while (this.backlog.length) {
        const batch = this.backlog.splice(0, 32)
        try {
          await this.request({ kind: 'save', changes: batch.flat() })
        } catch (error) {
          this.backlog.unshift(...batch)
          throw error
        }
      }
      this.failed = false
    } catch {
      this.failed = true
    } finally {
      this.retrying = false
    }
  }
}

export let journal: Journal | undefined
export function databasePath() {
  return (
    process.env.LP_DATABASE ||
    join(homedir(), '.local', 'share', 'local-party', 'local-party.sqlite')
  )
}
export async function openJournal(file: string) {
  if (journal) throw Error('记录服务已启动')
  const next = new Journal(file)
  await next.start()
  journal = next
}
export async function closeJournal() {
  const current = journal
  journal = undefined
  await current?.close()
}
