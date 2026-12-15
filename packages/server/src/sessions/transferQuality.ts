import {
  transferSteps,
  type LiveTask,
  type TaskRecord,
  type TransferResult,
  type TransferStep,
  type User,
  type RoomEvent,
  type Diagnostic,
} from '@local-party/shared'
import { logRef } from '../logger'
import { generateRecordId } from '../utils/idGenerator'

interface Task {
  record: TaskRecord
  receiverId: string
  size: number
  feedback?: number
  bytes?: number
  speed?: number
  stalled: boolean
  stale: boolean
}

export class TransferQuality {
  private tasks = new Map<string, Task>()
  private readonly alias: (clientId: string) => string
  private readonly save: (event: RoomEvent, task: TaskRecord) => void

  constructor(
    alias: (clientId: string) => string,
    save: (event: RoomEvent, task: TaskRecord) => void,
  ) {
    this.alias = alias
    this.save = save
  }

  invite(transfer: { id: string }, sender: User, receiver: User, size: number) {
    const now = Date.now()
    const task: Task = {
      record: {
        taskId: generateRecordId(),
        transferLogRef: logRef(transfer),
        started: now,
        updated: now,
        sender: this.alias(sender.clientId),
        receiver: this.alias(receiver.clientId),
        status: 'invited',
        step: 'invited',
        side: null,
        failure: null,
      },
      receiverId: receiver.id,
      size,
      stalled: false,
      stale: false,
    }
    this.tasks.set(transfer.id, task)
    this.taskEvent(task, 'task', null)
  }
  private taskEvent(
    t: Task,
    kind: RoomEvent['kind'],
    outcome: RoomEvent['outcome'],
  ) {
    this.save(
      {
        at: Date.now(),
        member: t.record.receiver,
        kind,
        outcome,
        taskId: t.record.taskId,
        step: t.record.status,
      },
      t.record,
    )
  }
  rebind(id: string, receiverId: string) {
    const task = this.tasks.get(id)
    if (task) task.receiverId = receiverId
  }
  step(id: string, step: TransferStep) {
    const t = this.tasks.get(id)
    if (!t || t.record.status === step) return
    Object.assign(t.record, { status: step, step, updated: Date.now() })
    this.taskEvent(t, 'task', null)
  }
  finish(
    id: string,
    result: TransferResult | { status: 'interrupted' },
    side: TaskRecord['side'] = null,
  ) {
    const t = this.tasks.get(id)
    if (!t) return
    if (t.stale) this.taskEvent(t, 'missing', 'unknown')
    if (t.stalled) this.taskEvent(t, 'stalled', 'unknown')
    const r = t.record
    r.status = result.status
    r.updated = Date.now()
    if (result.status === 'failed') {
      // The Socket boundary already validated both enums. Keep raw player
      // messages strictly on the peer-to-peer reply path.
      r.side = side
      r.failure = result.failure ?? 'unknown'
      if (result.step) r.step = result.step
    }
    this.taskEvent(t, r.status === 'failed' ? 'failed' : 'task', null)
    this.tasks.delete(id)
    return r
  }
  report(user: User, d: Extract<Diagnostic, { kind: 'receive' }>) {
    if (typeof d.transferId !== 'string' || !transferSteps.includes(d.step))
      return
    const t = this.tasks.get(d.transferId)
    if (
      !t ||
      user.id !== t.receiverId ||
      !Number.isSafeInteger(d.bytes) ||
      d.bytes < (t.bytes ?? 0) ||
      d.bytes > t.size ||
      typeof d.stalled !== 'boolean'
    )
      return
    const early = ['invited', 'preparing'].includes(t.record.step)
    if (
      early
        ? !['invited', 'preparing'].includes(d.step) || d.bytes !== 0
        : t.record.step === 'queued' ||
          transferSteps.indexOf(d.step) < transferSteps.indexOf(t.record.step)
    )
      return
    const now = Date.now()
    if (t.stale) {
      this.taskEvent(t, 'missing', 'recovered')
      t.stale = false
    }
    if (t.feedback && now > t.feedback)
      t.speed = Math.round(
        ((d.bytes - (t.bytes ?? 0)) * 1000) / (now - t.feedback),
      )
    t.feedback = now
    t.bytes = d.bytes
    this.step(d.transferId, d.step)
    const stalled = d.step === 'transferring' && d.stalled
    if (t.stalled !== stalled) {
      t.stalled = stalled
      this.taskEvent(t, 'stalled', stalled ? 'started' : 'recovered')
    }
  }
  tick(now: number) {
    for (const task of this.tasks.values()) {
      if (
        task.record.step === 'transferring' &&
        !task.stale &&
        now - (task.feedback ?? task.record.updated) >= 30000
      ) {
        if (task.stalled) this.taskEvent(task, 'stalled', 'unknown')
        task.stalled = false
        task.stale = true
        this.taskEvent(task, 'missing', 'started')
      }
    }
  }
  live(): LiveTask[] {
    return [...this.tasks.values()].map(t => ({
      ...t.record,
      ...(t.bytes !== undefined && {
        percent: Math.min(99, Math.floor((100 * t.bytes) / t.size)),
      }),
      ...(!t.stale && t.speed !== undefined && { speed: t.speed }),
      ...(t.feedback !== undefined && { feedback: t.feedback }),
      stalled: t.stalled,
      stale: t.stale,
    }))
  }
  end() {
    for (const task of this.tasks.values()) {
      if (task.stalled) this.taskEvent(task, 'stalled', 'unknown')
      if (task.stale) this.taskEvent(task, 'missing', 'unknown')
    }
  }
}
