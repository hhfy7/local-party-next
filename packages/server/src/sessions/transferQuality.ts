import {
  transferSteps,
  type TransferDiagnosis,
  type LiveTask,
  type TaskRecord,
  type TransferResult,
  type TransferStep,
  type User,
  type RoomEvent,
  type Diagnostic,
} from '@local-party/shared'
import type { RoomState } from '../state/RoomState'
import {
  formatIceTimeline,
  pathEvidence,
  type TransferEvidence,
} from '../state/iceStatus'
import { log, roomFields, memberNumber } from '../logger'

interface Task {
  transfer: TransferEvidence
  marks: TransferDiagnosis
  senderId: string
  senderClient: string
  receiverClient: string
  record: TaskRecord
  receiverId: string
  size: number
  feedback?: number
  bytes?: number
  speed?: number
  stalled: boolean
  stale: boolean
}

function snapshot(t: Task): TransferDiagnosis {
  const { signals, senderIce, receiverIce, overlapUntil, waiting, iceRounds } =
    t.transfer
  return {
    ...t.marks,
    ...(t.transfer.senderBuild && { senderBuild: t.transfer.senderBuild }),
    ...(t.transfer.receiverBuild && {
      receiverBuild: t.transfer.receiverBuild,
    }),
    ...(t.transfer.senderTrace && { senderTrace: t.transfer.senderTrace }),
    ...(t.transfer.receiverTrace && {
      receiverTrace: t.transfer.receiverTrace,
    }),
    ...(iceRounds?.length && { iceTimeline: formatIceTimeline(iceRounds) }),
    ...(t.feedback !== undefined && { feedbackAt: t.feedback }),

    ...(signals && {
      signals: { ...signals },
      overlap: !!overlapUntil,
      interrupted: !!waiting,
      ...pathEvidence(t.transfer),
    }),
    ...(iceRounds &&
      iceRounds.length > 1 && {
        retryAt: iceRounds.slice(1).map(entry => entry.at),
      }),
    ...(senderIce && { senderIce }),
    ...(receiverIce && { receiverIce }),
  }
}

export class TransferQuality {
  readonly recent: TaskRecord[] = []
  private tasks = new Map<string, Task>()
  constructor(
    private readonly room: RoomState,
    private readonly name: (alias: string) => string | undefined,
    private readonly alias: (clientId: string) => string,
    private readonly save: (event: RoomEvent, task: TaskRecord) => void,
  ) {}
  invite(
    transfer: TransferEvidence,
    sender: User,
    receiver: User,
    size: number,
  ) {
    const now = Date.now()
    const task: Task = {
      transfer,
      marks: {},
      senderId: sender.id,
      senderClient: sender.clientId,
      receiverClient: receiver.clientId,
      record: {
        senderName: sender.username,
        receiverName: receiver.username,
        taskId: transfer.taskId,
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
  people(id: string) {
    const t = this.tasks.get(id)
    if (!t) return
    return {
      sender: memberNumber(this.room, t.senderClient),
      receiver: memberNumber(this.room, t.receiverClient),
      senderName:
        this.name(t.record.sender) ?? t.record.senderName ?? undefined,
      receiverName:
        this.name(t.record.receiver) ?? t.record.receiverName ?? undefined,
    }
  }
  private context(t: Task) {
    const room = this.room
    return {
      ...roomFields(room),
      ...this.people(t.transfer.id),
      revision: room.media.revision,
      taskId: t.record.taskId,
      step: t.record.step,
      percent: t.marks.percent,
    }
  }
  private taskEvent(
    t: Task,
    kind: RoomEvent['kind'],
    outcome: RoomEvent['outcome'],
  ) {
    if (outcome && outcome !== 'unknown') {
      if (kind === 'stalled')
        log(outcome === 'started' ? 'transfer.stalled' : 'transfer.resumed', {
          ...this.context(t),
          checkpoint: t.marks.checkpoint,
          noWriteMs:
            t.marks.stalledSince !== undefined
              ? Date.now() - t.marks.stalledSince
              : undefined,
        })
      if (kind === 'missing')
        log(
          outcome === 'started'
            ? 'transfer.feedback_missing'
            : 'transfer.feedback_received',
          {
            ...this.context(t),
            feedbackAgeMs: Date.now() - (t.feedback ?? t.record.updated),
          },
        )
    }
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
  rebind(id: string, connection: string, key: 'senderId' | 'receiverId') {
    const task = this.tasks.get(id)
    if (task) task[key] = connection
  }
  step(id: string, step: TransferStep) {
    const t = this.tasks.get(id)
    if (!t || t.record.status === step) return
    if (step === 'connecting') t.marks.connectingAt = Date.now()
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
    this.expire(t, Date.now())
    if (t.stale) this.taskEvent(t, 'missing', 'unknown')
    if (t.stalled) this.taskEvent(t, 'stalled', 'unknown')
    const r = t.record
    r.status = result.status
    r.updated = Date.now()
    r.diagnosis = snapshot(t)
    if (result.status === 'completed') r.diagnosis.percent = 100
    if (result.status === 'failed') {
      if (result.checkpoint) r.diagnosis.checkpoint = result.checkpoint
      r.diagnosis.failureReason = result.reason
      if (result.details) r.diagnosis.failureDetails = result.details
      r.side = side
      r.failure = result.failure ?? 'unknown'
      if (result.step) r.step = result.step
    }
    this.taskEvent(t, r.status === 'failed' ? 'failed' : 'task', null)
    this.recent.unshift(r)
    if (this.recent.length > 5) this.recent.pop()
    this.tasks.delete(id)
    return r
  }
  report(user: User, d: Extract<Diagnostic, { kind: 'receive' | 'send' }>) {
    if (d.kind === 'send') {
      const t = this.tasks.get(d.transferId)
      if (
        t &&
        t.senderId === user.id &&
        t.marks.connectingAt !== undefined &&
        !t.transfer.waiting &&
        ['selectedAt', 'readyAt', 'submittedAt', 'acknowledgedAt'].includes(
          d.mark,
        ) &&
        t.marks[d.mark] === undefined
      )
        t.marks[d.mark] = Date.now()
      return
    }
    if (typeof d.transferId !== 'string' || !transferSteps.includes(d.step))
      return
    const t = this.tasks.get(d.transferId)
    if (
      !t ||
      user.id !== t.receiverId ||
      t.transfer.waiting ||
      (d.bytes !== 0 && d.step !== 'transferring' && d.step !== 'confirming') ||
      !Number.isSafeInteger(d.bytes) ||
      (d.reused !== undefined &&
        (!Number.isSafeInteger(d.reused) ||
          d.reused <= 0 ||
          d.reused >= t.size ||
          d.reused > d.bytes)) ||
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
    this.expire(t, now)
    if (t.stale) {
      this.taskEvent(t, 'missing', 'recovered')
      t.stale = false
      delete t.speed
    } else if (
      t.record.step === 'transferring' &&
      d.step === 'transferring' &&
      t.feedback &&
      now > t.feedback
    )
      t.speed = Math.round(
        ((d.bytes - (t.bytes ?? 0)) * 1000) / (now - t.feedback),
      )
    t.feedback = now
    t.bytes = d.bytes
    if (d.bytes > 0)
      t.marks.percent = Math.min(99, Math.floor((d.bytes * 100) / t.size))
    this.step(d.transferId, d.step)
    if (d.step === 'transferring' || d.step === 'confirming') {
      if (d.arrived === true) t.marks.arrivedAt ??= now
      if (d.bytes > (d.reused ?? 0) && t.marks.writtenAt === undefined) {
        t.marks.writtenAt = now
        log('transfer.first_write', {
          ...this.context(t),
          firstWriteMs: now - (t.marks.connectingAt ?? now),
        })
      }
      if (d.step === 'confirming' && d.committed === true && d.bytes === t.size)
        t.marks.committedAt ??= now
      if (
        d.stalled &&
        (d.checkpoint === 'write' ||
          d.checkpoint === 'first_chunk' ||
          d.checkpoint === 'next_chunk' ||
          d.checkpoint === 'interrupted')
      )
        t.marks.checkpoint = d.checkpoint
      else delete t.marks.checkpoint
    }
    const stalled = d.step === 'transferring' && d.stalled
    if (
      stalled &&
      t.marks.stalledSince === undefined &&
      d.noWriteMs !== undefined &&
      Number.isSafeInteger(d.noWriteMs) &&
      d.noWriteMs >= 15000 &&
      d.noWriteMs <= 86400000
    )
      t.marks.stalledSince = now - d.noWriteMs
    if (t.stalled !== stalled) {
      t.stalled = stalled
      this.taskEvent(t, 'stalled', stalled ? 'started' : 'recovered')
      if (!stalled) delete t.marks.stalledSince
    }
  }
  // A report or settlement can win the race with the periodic sweep.
  private expired(task: Task, now: number) {
    return (
      task.record.step === 'transferring' &&
      now - (task.feedback ?? task.record.updated) >= 30000
    )
  }
  private expire(task: Task, now: number) {
    if (task.stale || !this.expired(task, now)) return
    if (task.stalled) this.taskEvent(task, 'stalled', 'unknown')
    task.stalled = false
    delete task.marks.stalledSince
    task.stale = true
    this.taskEvent(task, 'missing', 'started')
  }
  tick(now: number) {
    for (const task of this.tasks.values()) this.expire(task, now)
  }
  live(): LiveTask[] {
    const now = Date.now()
    return [...this.tasks.values()].map(t => {
      const stale = t.stale || this.expired(t, now)
      const diagnosis = snapshot(t)
      if (stale) delete diagnosis.stalledSince
      return {
        ...t.record,
        senderName: this.name(t.record.sender) ?? t.record.senderName ?? null,
        receiverName:
          this.name(t.record.receiver) ?? t.record.receiverName ?? null,
        diagnosis,
        ...(t.marks.percent !== undefined && { percent: t.marks.percent }),
        ...(!stale && t.speed !== undefined && { speed: t.speed }),
        ...(t.feedback !== undefined && { feedback: t.feedback }),
        stalled: !stale && t.stalled,
        stale,
      }
    })
  }
  end() {
    this.tick(Date.now())
    for (const task of this.tasks.values()) {
      if (task.stalled) this.taskEvent(task, 'stalled', 'unknown')
      if (task.stale) this.taskEvent(task, 'missing', 'unknown')
    }
  }
}
