import type { RestoredRoom, RoomSnapshot } from '../state/recovery'
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type {
  SettingsSnapshot,
  CloseRecord,
  HistoryPage,
  TaskRecord,
} from '@local-party/shared'
import type { Filters, Request } from './messages'
import type { Change } from '../sessions/records'
import { Backlog, capacity, type Batch } from './backlog'
import { log } from '../logger'

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}
class StorageError extends Error {
  constructor(readonly code: string) {
    super(
      code === 'room_snapshot'
        ? '无法恢复房间快照，请检查原数据卷和密钥'
        : code === 'schema'
          ? '数据库版本不匹配'
          : '记录服务不可用',
    )
  }
}
export class Journal {
  private worker: Worker
  private serial = 0
  private waiting = new Map<number, Pending>()
  private backlog = new Backlog()
  private order = 0
  private saving = new Set<Promise<boolean>>()
  private unavailableSince: number | undefined
  private dropped = 0
  private replayed = 0
  private dead = false
  private closing = false
  private recovery: Promise<void> | undefined
  private timer?: NodeJS.Timeout
  private purge?: NodeJS.Timeout
  get writable() {
    return this.unavailableSince === undefined && !this.dead && !this.closing
  }
  get health() {
    return {
      storageWritable: this.writable,
      storageWorkerAlive: !this.dead,
      pendingWrites: this.backlog.length + this.saving.size,
      dropped: this.dropped,
    }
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
      if (error) pending.reject(new StorageError(error))
      else pending.resolve(value)
    })
    const stop = () => {
      if (this.dead) return
      this.dead = true
      clearInterval(this.timer)
      clearInterval(this.purge)
      if (!this.closing) log('storage.worker_exited', this.health)
      for (const item of this.waiting.values())
        item.reject(new StorageError('worker'))
      this.waiting.clear()
    }
    this.worker.on('error', stop)
    this.worker.on('exit', stop)
  }
  private async request<T = void>(request: Request): Promise<T> {
    if (this.dead) throw new StorageError('worker')
    const id = ++this.serial
    try {
      if (this.waiting.size >= capacity) throw new StorageError('capacity')
      const { promise, resolve, reject } = Promise.withResolvers<unknown>()
      this.waiting.set(id, { resolve, reject })
      // A synchronous dispatch failure must block later writes in this turn.
      this.worker.postMessage({ id, request })
      return (await promise) as T
    } catch (error) {
      this.waiting.delete(id)
      const failure =
        error instanceof StorageError ? error : new StorageError('dispatch')
      if (
        this.unavailableSince === undefined &&
        !this.dead &&
        request.kind !== 'start' &&
        request.kind !== 'stop'
      ) {
        this.unavailableSince = Date.now()
        log('storage.unavailable', {
          action: request.kind,
          code: failure.code,
          ...this.health,
        })
      }
      throw failure
    }
  }
  private config!: SettingsSnapshot
  get configuration() {
    return this.config
  }
  get settings() {
    return this.config.values
  }

  async configure(snapshot: SettingsSnapshot) {
    if (!this.writable) throw Error('数据库不可写')
    // The Worker compares revisions atomically, including overlapping requests.
    if (!(await this.request<boolean>({ kind: 'configure', snapshot })))
      return null
    this.config = { revision: snapshot.revision + 1, values: snapshot.values }
    return this.config
  }
  restored: RestoredRoom[] = []
  async checkpoint(rooms: RoomSnapshot[]) {
    if (!rooms.length) return true
    if (!this.writable) return false
    // Never replay an obsolete snapshot after recovery. The next tick
    // collects current state, in the same FIFO as session termination.
    try {
      await this.request({ kind: 'checkpoint', rooms })
      return true
    } catch {
      return false
    }
  }
  async start() {
    try {
      this.restored = await this.request<RestoredRoom[]>({ kind: 'start' })
      this.config = await this.request<SettingsSnapshot>({ kind: 'settings' })
    } catch (error) {
      this.closing = true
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
    this.closing = true
    clearInterval(this.timer)
    clearInterval(this.purge)
    // Let every already dispatched save either commit or enter the backlog.
    await Promise.all(this.saving)
    await this.retry()
    try {
      if (!this.dead) await this.request({ kind: 'stop' })
    } finally {
      if (this.backlog.length) log('storage.unsaved', this.health)
      await this.worker.terminate()
    }
    if (this.backlog.length) throw new StorageError('unsaved')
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
  liveTask(number: string) {
    return this.request<{ sessionId: string; task: TaskRecord } | undefined>({
      kind: 'liveTask',
      number,
    })
  }
  history(filters: Filters) {
    return this.request<HistoryPage>({ kind: 'history', filters })
  }

  save(changes: Change[]) {
    if (this.closing) return Promise.reject(new StorageError('closing'))
    const batch = { order: ++this.order, changes }
    if (!this.writable) return Promise.resolve(this.defer(batch))
    const saved = this.request({ kind: 'save', changes }).then(
      () => true,
      () => this.defer(batch),
    )
    this.saving.add(saved)
    void saved.then(() => this.saving.delete(saved))
    return saved
  }
  private defer(batch: Batch) {
    if (!this.backlog.append(batch)) {
      this.dropped++
      if (this.dropped === 1) log('storage.backlog_dropped', this.health)
    }
    return false
  }
  retry() {
    if (this.recovery) return this.recovery
    if (this.unavailableSince === undefined || this.dead)
      return Promise.resolve()
    this.recovery = this.recover(this.unavailableSince).finally(() => {
      this.recovery = undefined
    })
    return this.recovery
  }
  private async recover(since: number) {
    // Do not let a later end-of-session record overtake an older failed save.
    await Promise.all(this.saving)
    try {
      await this.request({ kind: 'probe' })
      this.backlog.orderForReplay()
      while (this.backlog.length) {
        this.replayed += await this.backlog.commitNext(changes =>
          this.request({ kind: 'save', changes }),
        )
      }
    } catch {
      // The Worker retains its write barrier until the next successful probe.
      return
    }
    this.unavailableSince = undefined
    log('storage.recovered', {
      durationMs: Math.max(0, Date.now() - since),
      replayed: this.replayed,
      dropped: this.dropped,
    })
    this.dropped = 0
    this.replayed = 0
  }
}

export function databasePath() {
  return (
    process.env.LP_DATABASE ||
    join(homedir(), '.local', 'share', 'local-party', 'local-party.sqlite')
  )
}
export async function openJournal(file: string) {
  const journal = new Journal(file)
  await journal.start()
  return journal
}
