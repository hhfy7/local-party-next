import { PlaybackQuality } from './playbackQuality'
import { SourceRequests } from './sourceRequests'
import { TransferQuality } from './transferQuality'
import { canPlay } from '@local-party/shared'
import type {
  CloseRecord,
  Departure,
  Diagnostic,
  Ending,
  LiveRoom,
  RoomEvent,
  SessionSummary,
  TaskRecord,
  User,
} from '@local-party/shared'
import { log, roomFields, memberNumber } from '../logger'
import type { RoomState, RoomMember } from '../state/RoomState'
import type { Change } from './records'
import { livePlayback } from './sourceQuality'

const sessions = new WeakMap<RoomState, Screening>()
export function screening(room: RoomState) {
  let s = sessions.get(room)
  if (!s) {
    s = new Screening(room)
    sessions.set(room, s)
  }
  return s
}

class Screening {
  readonly summary: SessionSummary
  private buffers = new Map<string, { count: number; ms: number }>()
  private names = new Map<string, string>()
  readonly events: RoomEvent[] = []
  readonly playback: PlaybackQuality
  readonly transfers: TransferQuality
  private staged?: Change[]
  readonly sources: SourceRequests
  private timings: { identifyMs: number; resolveMs: number } | undefined
  private lastSaved = Date.now()
  private room: RoomState

  constructor(room: RoomState) {
    this.room = room
    for (const user of room.users)
      this.names.set(this.alias(user.clientId), user.username)
    this.transfers = new TransferQuality(
      room,
      alias => this.names.get(alias),
      clientId => this.alias(clientId),
      (event, task) => this.save(event, task),
    )
    this.playback = new PlaybackQuality(
      room,
      id => this.alias(id),
      this.event.bind(this),
    )
    this.sources = new SourceRequests(room, event => this.save(event))
    const now = Date.now()
    this.summary = {
      roomCode: room.id,
      roomName: room.name,
      sessionId: room.instanceId,
      started: now,
      lastActive: now,
      peak: this.online,
      together: null,
      ended: null,
      reason: null,
      gap: 0,
    }
  }
  private get online() {
    return this.room.users.filter(user => !user.awaitingReceipt).length
  }
  get id() {
    return this.summary.sessionId
  }
  get closing() {
    return !!this.staged || !!this.summary.reason
  }
  alias(clientId: string) {
    // A first admission gets the next position when roomStore.addMember commits it.
    const order = this.room.memberOrder
    const index = order?.get(clientId) ?? order?.size ?? 0
    return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
  }
  lastNickname(clientId: string) {
    return this.names.get(this.alias(clientId))
  }
  create() {
    const event: RoomEvent = {
      at: this.summary.started,
      member: 'A',
      memberName: this.room.users[0]?.username ?? null,
      kind: 'created',
      outcome: null,
    }
    this.events.push(event)
    return this.room.writer.create({ session: { ...this.summary }, event })
  }
  private save(event?: RoomEvent, task?: TaskRecord, operation?: CloseRecord) {
    if (event) {
      if (event.member) event.memberName = this.names.get(event.member) ?? null
      this.events.push(event)
      if (this.events.length > 60) this.events.shift()
    }
    const now = Date.now()
    this.lastSaved = now
    if (this.room.users.length) this.summary.lastActive = now
    const change: Change = {
      session: { ...this.summary },
      ...(event && { event }),
      ...(task && { task: { ...task } }),
      ...(operation && { operation }),
    }
    if (this.staged) this.staged.push(change)
    else
      void this.room.writer.save([change]).then(ok => {
        if (!ok) this.summary.gap = 1
      })
  }
  event(
    kind: RoomEvent['kind'],
    clientId?: string,
    outcome: RoomEvent['outcome'] = null,
    detail?: Pick<
      RoomEvent,
      'source' | 'phase' | 'result' | 'elapsed' | 'error' | 'departure'
    >,
  ) {
    if (this.summary.reason) return
    const at = Date.now()
    if (kind === 'buffering' && clientId) {
      const key = this.alias(clientId)
      const totals = this.buffers.get(key) ?? { count: 0, ms: 0 }
      if (outcome === 'started') totals.count++
      if (outcome === 'recovered') totals.ms += detail?.elapsed ?? 0
      this.buffers.set(key, totals)
    }
    if (
      clientId &&
      [
        'missing',
        'drift',
        'buffering',
        'blocked',
        'previewError',
        'playError',
      ].includes(kind) &&
      !detail?.source &&
      (outcome === 'started' || outcome === 'recovered')
    ) {
      log(outcome === 'started' ? 'media.issue' : 'media.recovered', {
        ...roomFields(this.room),
        member: memberNumber(this.room, clientId),
        memberName: this.names.get(this.alias(clientId)),
        revision: this.room.media.revision,
        reason: kind,
        durationMs: detail?.elapsed,
      })
    }
    if (kind === 'together') {
      if (this.summary.together !== null) return
      this.summary.together = at
    }
    if (kind === 'together' || kind === 'resumed')
      log(kind === 'together' ? 'media.together' : 'media.resumed', {
        ...roomFields(this.room),
        revision: this.room.media.revision,
        memberName: clientId ? this.names.get(this.alias(clientId)) : undefined,
        member: clientId ? memberNumber(this.room, clientId) : undefined,
        durationMs:
          kind === 'together'
            ? Math.max(0, at - this.summary.started)
            : detail?.elapsed,
      })
    this.save({
      kind,
      at,
      member: clientId ? this.alias(clientId) : null,
      outcome,
      ...detail,
    })
  }
  renamed(user: User, previousName: string) {
    const member = this.alias(user.clientId)
    this.names.set(member, user.username)
    this.save({
      at: Date.now(),
      kind: 'renamed',
      member,
      previousName,
      outcome: null,
    })
    log('room.renamed', { ...roomFields(this.room, user), previousName })
  }
  confirmed(
    member: RoomMember,
    kind: 'created' | 'joined' | 'returned',
    replaced: boolean,
  ) {
    this.names.set(this.alias(member.clientId), member.username)
    const members = this.online
    const host = member.id === this.room.hostId
    this.summary.peak = Math.max(this.summary.peak, members)
    // The durable creation already owns the 'created' event.
    if (kind === 'created') this.save()
    else {
      this.event(kind, member.clientId)
      if (host) this.event('host', member.clientId)
    }
    const admission = {
      created: 'room.created',
      joined: 'room.joined',
      returned: 'room.resumed',
    } as const
    log(admission[kind], {
      ...roomFields(this.room, member),
      host,
      members,
      replaced,
    })
  }
  leave(
    user: RoomMember,
    departure: Departure,
    reason: string = departure,
    recoveryMs?: number,
  ) {
    this.names.set(this.alias(user.clientId), user.username)
    this.playback.clear(user)
    this.summary.lastActive = Date.now()
    const host = this.room.hostId === user.id
    const confirmed = !user.awaitingReceipt
    const kind = !confirmed
      ? 'unconfirmed'
      : departure === 'disconnect' || departure === 'replaced'
        ? 'disconnected'
        : 'left'
    this.event(kind, user.clientId, null, { departure })
    log('room.left', {
      ...roomFields(this.room, user),
      host,
      reason,
      departure,
      confirmed,
      members: this.online,
      recoveryMs: host ? recoveryMs : undefined,
    })
    if (host) this.resetPlayback()
  }
  resetPlayback() {
    this.sources.clear()
    this.playback.reset()
  }
  media(
    user: User,
    changed: boolean,
    timings?: { identifyMs: number; resolveMs: number },
  ) {
    if (changed) {
      this.buffers.clear()
      this.resetPlayback()
      this.timings = timings
      const source = this.room.media.source
      if (source)
        this.event('media', user.clientId, null, {
          source: source.kind === 'file' ? 'file' : source.provider.id,
        })
    } else {
      this.playback.clear(user)
      if (canPlay(user, this.room.media)) this.event('matched', user.clientId)
    }
  }
  report(user: RoomMember, d: Diagnostic) {
    if (
      this.closing ||
      user.awaitingReceipt ||
      d.sessionId !== this.id ||
      d.revision !== this.room.media.revision
    )
      return
    if (d.kind === 'receive' || d.kind === 'send')
      this.transfers.report(user, d)
    else this.playback.report(user, d)
  }
  tick(now: number) {
    if (this.closing) return
    const room = this.room
    if (room.users.length && now - this.lastSaved >= 60000) this.save()
    this.playback.tick(now)
    this.transfers.tick(now)
  }
  live(protectedHost: boolean): LiveRoom {
    const room = this.room
    const members = this.playback.members()
    for (const m of members) {
      const buffers = this.buffers.get(m.alias)
      if (buffers) m.buffers = { ...buffers }
    }
    const tasks = this.transfers.live()
    const host = members.find(m => m.host)
    const attempt = this.sources.latest()
    const playback = livePlayback(
      room,
      protectedHost || !host || host.stale || !!host.issue,
      this.timings,
    )
    return {
      ...this.summary,
      ...(playback && { playback }),
      ...(attempt && { attempt }),
      online: this.online,
      code: room.id,
      name: room.name,
      members,
      tasks,
      recentTasks: this.transfers.recent,
      stage: protectedHost
        ? 'reconnecting'
        : !members.length
          ? 'empty'
          : (room.media.playback?.state ?? 'lobby'),
      attention:
        members.some(m => m.issue) ||
        tasks.some(t => t.stalled) ||
        !!(!playback && attempt?.result && attempt.result !== 'ok'),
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
    for (const user of this.room.users) this.playback.clear(user)
    this.transfers.end()
    this.summary.reason = reason
    this.summary.ended = Date.now()
    this.save(
      { at: this.summary.ended, member: null, kind: reason, outcome: null },
      undefined,
      operation,
    )
    return this.staged ? this.room.writer.save(this.staged) : undefined
  }
}
