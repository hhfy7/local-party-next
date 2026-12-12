import { randomBytes } from 'node:crypto'
import {
  failureKinds,
  isReady,
  playbackIssues,
  transferSteps,
} from '@local-party/shared'
import type {
  CloseRecord,
  Diagnostic,
  Ending,
  LiveRoom,
  LiveTask,
  PlaybackIssue,
  RoomEvent,
  SessionSummary,
  TaskRecord,
  TransferResult,
  TransferStep,
  User,
} from '@local-party/shared'
import type { RoomState } from '../state/RoomState'
import type { Change } from './messages'
import { journal } from './journal'

interface Feedback {
  playing: boolean
  at?: number
  issue?: PlaybackIssue
  stale?: boolean
}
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

const sessions = new WeakMap<RoomState, Screening>()
export function screening(room: RoomState) {
  let s = sessions.get(room)
  if (!s) {
    s = new Screening(room)
    sessions.set(room, s)
  }
  return s
}
const makeId = () => randomBytes(10).toString('hex')

class Screening {
  readonly summary: SessionSummary
  readonly events: RoomEvent[] = []
  private feedback = new Map<string, Feedback>()
  private tasks = new Map<string, Task>()
  private staged?: Change[]
  private waitingAt?: number
  private playingSince?: number
  private lastSaved = Date.now()
  private room: RoomState

  constructor(room: RoomState) {
    this.room = room
    const now = Date.now()
    this.summary = {
      sessionId: makeId(),
      started: now,
      lastActive: now,
      peak: room.users.length,
      together: null,
      ended: null,
      reason: null,
      gap: 0,
    }
  }
  get id() {
    return this.summary.sessionId
  }
  get closing() {
    return !!this.staged || !!this.summary.reason
  }
  alias(clientId: string) {
    const index = this.room.memberOrder?.get(clientId) ?? 0
    return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
  }
  create() {
    const event: RoomEvent = {
      at: this.summary.started,
      member: 'A',
      kind: 'created',
      outcome: null,
    }
    this.events.push(event)
    return journal?.create({ session: { ...this.summary }, event })
  }
  private save(event?: RoomEvent, task?: TaskRecord, operation?: CloseRecord) {
    if (event) {
      this.events.push(event)
      if (this.events.length > 60) this.events.shift()
    }
    const now = Date.now()
    this.lastSaved = now
    if (this.room.users.length) this.summary.lastActive = now
    this.summary.peak = Math.max(this.room.users.length, this.summary.peak)
    const change: Change = {
      session: { ...this.summary },
      event,
      task: task && { ...task },
      operation,
    }
    if (this.staged) this.staged.push(change)
    else
      void journal?.save([change]).then(ok => {
        if (!ok) this.summary.gap = 1
      })
  }
  event(
    kind: RoomEvent['kind'],
    clientId?: string,
    outcome: RoomEvent['outcome'] = null,
  ) {
    if (!this.summary.reason)
      this.save({
        kind,
        at: Date.now(),
        member: clientId ? this.alias(clientId) : null,
        outcome,
      })
  }
  private clear(user: User) {
    const prev = this.feedback.get(user.id)
    if (prev?.stale) this.event('missing', user.clientId, 'unknown')
    if (prev?.issue) this.event(prev.issue, user.clientId, 'unknown')
    this.feedback.delete(user.id)
  }
  leave(user: User, permanent: boolean) {
    this.clear(user)
    this.summary.lastActive = Date.now()
    this.event(permanent ? 'left' : 'disconnected', user.clientId)
    if (this.room.hostId === user.id) this.resetPlayback()
  }
  resetPlayback() {
    for (const user of this.room.users) this.clear(user)
    this.waitingAt = undefined
    this.playingSince = undefined
  }
  media(user: User, changed: boolean) {
    if (changed) {
      this.resetPlayback()
      if (this.room.media.source) this.event('media', user.clientId)
    } else {
      this.clear(user)
      if (isReady(user, this.room.media)) this.event('matched', user.clientId)
    }
  }
  onlineReady(user: User) {
    const ready = isReady(user, this.room.media)
    const prev = this.feedback.get(user.id)
    if (prev?.stale) this.event('missing', user.clientId, 'recovered')
    if (prev?.issue)
      this.event(
        prev.issue,
        user.clientId,
        ready && prev.issue === 'playError' ? 'recovered' : 'unknown',
      )
    if (!ready) this.event('playError', user.clientId, 'started')
    else if (user.id !== this.room.hostId) this.event('matched', user.clientId)
    this.feedback.set(user.id, {
      at: Date.now(),
      playing: ready && !!prev?.playing,
      issue: ready ? undefined : 'playError',
    })
  }
  playback() {
    const state = this.room.media.playback?.state
    const host = this.room.users.find(m => m.id === this.room.hostId)
    if (!host) return
    const now = Date.now()
    const f = this.feedback.get(host.id) ?? { playing: false }
    f.at = now
    f.playing = state === 'playing'
    if (state === 'waiting') this.waitingAt ??= now
    else this.waitingAt = undefined
    if (state === 'playing') this.playingSince ??= now
    else this.playingSince = undefined
    if (f.issue === 'buffering' && state !== 'waiting') {
      this.event(
        'buffering',
        host.clientId,
        state === 'playing' ? 'recovered' : 'unknown',
      )
      f.issue = undefined
    }
    if (f.stale) {
      this.event('missing', host.clientId, 'recovered')
      f.stale = false
    }
    this.feedback.set(host.id, f)
  }
  private player(user: User, d: Extract<Diagnostic, { kind: 'player' }>) {
    if (
      typeof d.playing !== 'boolean' ||
      (d.issue !== null && !playbackIssues.includes(d.issue))
    )
      return
    const host = user.id === this.room.hostId
    const matched = isReady(user, this.room.media)
    if (this.room.media.source?.kind === 'online' && !matched) return
    if (
      d.issue &&
      d.issue !== 'playError' &&
      d.issue !== 'previewError' &&
      (!matched || host)
    )
      return
    if (
      d.issue === 'drift' &&
      (user.followState !== 'following' ||
        this.room.media.playback?.state !== 'playing')
    )
      return
    if (
      d.issue === 'buffering' &&
      (this.room.media.playback?.state !== 'playing' ||
        user.followState === 'local')
    )
      return
    const old = this.feedback.get(user.id)
    const issue = d.issue ?? undefined
    if (old?.stale) this.event('missing', user.clientId, 'recovered')
    if (old?.issue !== issue) {
      if (old?.issue)
        this.event(
          old.issue,
          user.clientId,
          d.playing ? 'recovered' : 'unknown',
        )
      if (issue) this.event(issue, user.clientId, 'started')
    }
    const playing = matched && d.playing && user.followState === 'following'
    this.feedback.set(user.id, { at: Date.now(), playing, issue })
    if (
      !host &&
      playing &&
      !issue &&
      !this.summary.together &&
      user.followState === 'following' &&
      this.room.media.playback?.state === 'playing'
    ) {
      this.summary.together = Date.now()
      this.event('together', user.clientId)
    }
  }
  invite(id: string, sender: User, receiver: User, size: number) {
    const now = Date.now()
    const task: Task = {
      record: {
        taskId: makeId(),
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
    this.tasks.set(id, task)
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
  step(id: string, step: TransferStep) {
    const t = this.tasks.get(id)
    if (!t || t.record.status === step) return
    Object.assign(t.record, { status: step, step, updated: Date.now() })
    this.taskEvent(t, 'task', null)
  }
  finish(id: string, result: TransferResult, source?: string) {
    const t = this.tasks.get(id)
    if (!t) return
    if (t.stale) this.taskEvent(t, 'missing', 'unknown')
    if (t.stalled) this.taskEvent(t, 'stalled', 'unknown')
    const r = t.record
    r.status = result.status
    r.updated = Date.now()
    if (result.status === 'failed') {
      r.side = source ? (source === t.receiverId ? 'receiver' : 'sender') : null
      r.failure =
        result.failure && failureKinds.includes(result.failure)
          ? result.failure
          : 'unknown'
      if (result.step && transferSteps.includes(result.step))
        r.step = result.step
    }
    this.taskEvent(t, r.status === 'failed' ? 'failed' : 'task', null)
    this.tasks.delete(id)
  }
  report(user: User, d: Diagnostic) {
    if (
      this.closing ||
      d.sessionId !== this.id ||
      d.revision !== this.room.media.revision
    )
      return
    if (d.kind === 'player') return this.player(user, d)
    if (
      d.kind !== 'receive' ||
      typeof d.transferId !== 'string' ||
      !transferSteps.includes(d.step)
    )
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
    if (this.closing) return
    const room = this.room
    if (room.users.length && now - this.lastSaved >= 60000) this.save()
    for (const user of room.users) {
      // A failed online source suspends heartbeats until the next decoded frame.
      if (
        user.onlinePlayback?.revision === room.media.revision &&
        user.onlinePlayback.status === 'failed'
      )
        continue
      const f = this.feedback.get(user.id) ?? { playing: false }
      if (
        user.id === room.hostId &&
        this.waitingAt &&
        now - this.waitingAt >= 2000 &&
        !f.issue &&
        !f.stale
      ) {
        f.issue = 'buffering'
        this.event('buffering', user.clientId, 'started')
      }
      const expected =
        user.id === room.hostId
          ? (this.playingSince ?? this.waitingAt)
          : isReady(user, room.media) && user.followState !== 'local'
            ? this.playingSince
            : undefined
      if (
        expected &&
        !f.stale &&
        now - Math.max(expected, f.at ?? 0) >=
          (user.id === room.hostId ? 8000 : 90000)
      ) {
        if (f.issue) this.event(f.issue, user.clientId, 'unknown')
        f.issue = undefined
        f.stale = true
        this.event('missing', user.clientId, 'started')
      }
      this.feedback.set(user.id, f)
    }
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
  live(protectedHost: boolean): LiveRoom {
    const room = this.room
    const members = room.users.map(user => {
      const f = this.feedback.get(user.id)
      const host = room.hostId === user.id
      return {
        alias: this.alias(user.clientId),
        name: user.username,
        host,
        mode: host
          ? ('host' as const)
          : isReady(user, room.media)
            ? (user.followState ?? 'following')
            : ('unmatched' as const),
        playing: f?.playing ?? false,
        feedback: f?.at,
        issue: f?.issue,
        stale: !!f?.stale,
      }
    })
    const tasks: LiveTask[] = [...this.tasks.values()].map(t => ({
      ...t.record,
      percent:
        t.bytes === undefined
          ? undefined
          : Math.min(99, Math.floor((100 * t.bytes) / t.size)),
      speed: t.stale ? undefined : t.speed,
      feedback: t.feedback,
      stalled: t.stalled,
      stale: t.stale,
    }))
    return {
      ...this.summary,
      code: room.id,
      name: room.name,
      members,
      tasks,
      stage: protectedHost
        ? 'reconnecting'
        : !members.length
          ? 'empty'
          : (room.media.playback?.state ?? 'lobby'),
      attention: members.some(m => m.issue) || tasks.some(t => t.stalled),
      missing: members.some(m => m.stale) || tasks.some(t => t.stale),
      impact: JSON.stringify([
        members.map(m => m.alias).sort(),
        tasks.map(t => t.taskId).sort(),
      ]),
      events: this.events,
    }
  }
  beginClose() {
    this.staged = []
  }
  end(reason: Ending, operation?: CloseRecord) {
    if (this.summary.reason) return
    for (const user of this.room.users) this.clear(user)
    for (const task of this.tasks.values()) {
      if (task.stalled) this.taskEvent(task, 'stalled', 'unknown')
      if (task.stale) this.taskEvent(task, 'missing', 'unknown')
    }
    this.summary.reason = reason
    this.summary.ended = Date.now()
    this.save(
      { at: this.summary.ended, member: null, kind: reason, outcome: null },
      undefined,
      operation,
    )
    if (this.staged) return journal?.save(this.staged)
  }
}
