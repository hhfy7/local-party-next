import { canPlay, playbackIssues } from '@local-party/shared'
import type {
  Diagnostic,
  PlaybackSample,
  LiveMember,
  PlaybackIssue,
  RoomEvent,
  User,
} from '@local-party/shared'
import type { RoomState } from '../state/RoomState'
import { log, roomFields } from '../logger'
import { platform } from './sourceQuality'

const hostTimeout = 8000
const memberTimeout = 90000

interface Feedback {
  sample?: PlaybackSample
  issueSince?: number | undefined
  recovery?: LiveMember['recovery']
  error?: LiveMember['error']
  manual?: boolean
  resumeFrom?: number | undefined
  playing: boolean
  at?: number
  issue?: PlaybackIssue | undefined
  stale?: boolean | undefined
}

export class PlaybackQuality {
  private feedback = new Map<string, Feedback>()
  private lastChange = 0
  discardSample(user: User) {
    const f = this.feedback.get(user.id)
    if (f) delete f.sample
  }
  private waitingAt: number | undefined
  private playingSince: number | undefined
  constructor(
    private room: RoomState,
    private alias: (clientId: string) => string,
    private event: (
      kind: RoomEvent['kind'],
      clientId: string,
      outcome?: RoomEvent['outcome'],
      detail?: Pick<RoomEvent, 'source' | 'elapsed' | 'error' | 'result'>,
    ) => void,
  ) {}

  private hostExpired(now: number, playback = this.room.media.playback) {
    // A decoded frame starts a new wait for a heartbeat without advancing
    // the room clock. The dashboard and the periodic check use the same window.
    const expected = this.playingSince ?? this.waitingAt
    return (
      !!playback &&
      (playback.state === 'playing' || playback.state === 'waiting') &&
      (expected === undefined || now - expected >= hostTimeout) &&
      now - playback.sampledAt >= hostTimeout
    )
  }

  private hostPlaying(now: number) {
    const room = this.room
    const host = room.users.find(m => m.id === room.hostId)
    const playback = room.media.playback
    if (
      !host ||
      host.awaitingReceipt ||
      host.playbackStatus === 'failed' ||
      playback?.state !== 'playing' ||
      playback.revision !== room.media.revision ||
      this.playingSince === undefined ||
      this.hostExpired(now)
    )
      return false
    const feedback = this.feedback.get(host.id)
    return !feedback?.issue && !feedback?.stale
  }

  clear(user: User) {
    const prev = this.feedback.get(user.id)
    if (prev?.stale) this.event('missing', user.clientId, 'unknown')
    if (prev?.issue) this.event(prev.issue, user.clientId, 'unknown')
    this.feedback.delete(user.id)
  }
  reset() {
    this.lastChange = 0
    for (const user of this.room.users) {
      // A host reconnect does not fix a viewer's failed stream.
      if (user.playbackStatus === 'failed') continue
      this.clear(user)
    }
    this.waitingAt = undefined
    this.playingSince = undefined
  }
  beforeDeviceChange(user: User, next: User['playbackStatus']) {
    const now = Date.now()
    if (next === 'failed') {
      // A decoder failure can freeze playback without a host command. Settle
      // overdue feedback before losing the old clock and readiness flags.
      this.tick(now)
      if (user.id === this.room.hostId) {
        this.playingSince = undefined
        this.waitingAt = undefined
      }
    } else if (
      next === 'ready' &&
      user.id === this.room.hostId &&
      (user.playbackStatus === 'failed' || this.waitingAt === undefined) &&
      this.room.media.playback?.state === 'waiting'
    ) {
      // The first frame starts a new wait for a heartbeat. Members only
      // need to report again once the host actually resumes playback.
      this.waitingAt = now
    }
  }
  onlineReady(user: User) {
    const media = this.room.media.source
    if (media?.kind !== 'online') return
    const source = media.provider.id
    const ready = canPlay(user, this.room.media)
    const prev = this.feedback.get(user.id)
    const stale = prev?.stale && ready && user.id === this.room.hostId
    if (prev?.stale && !stale)
      this.event('missing', user.clientId, ready ? 'recovered' : 'unknown')
    const now = Date.now()
    const recovered = ready && prev?.issue === 'playError'
    const result =
      recovered && source === 'bilibili' && prev.recovery === 'decoding'
        ? prev.manual
          ? 'manual'
          : 'automatic'
        : undefined
    const since = prev?.issueSince
    const elapsed = since === undefined ? undefined : Math.max(0, now - since)
    if (prev?.issue)
      this.event(
        prev.issue,
        user.clientId,
        recovered ? 'recovered' : 'unknown',
        {
          source,
          ...(elapsed !== undefined && { elapsed }),
          ...(result && { result }),
        },
      )
    const context = {
      ...roomFields(this.room, user),
      revision: this.room.media.revision,
      source,
    }
    if (!ready) {
      log('media.playback_failed', context)
      if (source === 'bilibili')
        platform.failed(
          this.room.instanceId + ':' + this.alias(user.clientId),
          now,
        )
      this.event('playError', user.clientId, 'started', { source })
    } else {
      if (source === 'bilibili' && recovered && elapsed !== undefined)
        platform.recovered(elapsed, now, result === 'automatic')
      if (recovered)
        log('media.frame_recovered', { ...context, durationMs: elapsed })
      else this.event('frame', user.clientId)
    }
    this.feedback.set(user.id, {
      at: now,
      stale,
      playing: ready && !!prev?.playing,
      issue: ready ? undefined : 'playError',
      issueSince: ready ? undefined : now,
      resumeFrom:
        recovered &&
        (this.room.media.playback?.state === 'playing' ||
          this.room.media.playback?.state === 'waiting')
          ? since
          : undefined,
    })
  }
  hostUpdate(previous?: RoomState['media']['playback']) {
    const playback = this.room.media.playback
    if (playback && playback.kind !== 'heartbeat') {
      this.lastChange = playback.sequence
      for (const feedback of this.feedback.values()) delete feedback.sample
    }
    const state = playback?.state
    const host = this.room.users.find(m => m.id === this.room.hostId)
    if (!host) return
    const now = Date.now()
    const f = this.feedback.get(host.id) ?? { playing: false }
    // Check the previous sample before the new command renews the host clock.
    if (previous) this.expire(host, f, playback?.sampledAt ?? now, previous)
    if (f.stale) this.waitingAt = undefined
    f.at = now
    f.playing = state === 'playing'
    if (state === 'waiting') this.waitingAt ??= now
    else this.waitingAt = undefined
    if (state === 'playing') this.playingSince ??= now
    else this.playingSince = undefined
    if (state !== 'playing' && state !== 'waiting')
      for (const feedback of this.feedback.values())
        feedback.resumeFrom = undefined
    if (f.issue === 'buffering' && state !== 'waiting') {
      this.event(
        'buffering',
        host.clientId,
        state === 'playing' ? 'recovered' : 'unknown',
        f.issueSince === undefined
          ? undefined
          : { elapsed: Math.max(0, now - f.issueSince) },
      )
      f.issue = undefined
      f.issueSince = undefined
    }
    if (f.stale) {
      this.event('missing', host.clientId, 'recovered')
      f.stale = false
    }
    this.feedback.set(host.id, f)
    if (f.resumeFrom !== undefined && this.hostPlaying(now)) {
      this.event('resumed', host.clientId, null, {
        elapsed: Math.max(0, now - f.resumeFrom),
      })
      f.resumeFrom = undefined
    }
  }
  private player(user: User, d: Extract<Diagnostic, { kind: 'player' }>) {
    if (
      typeof d.playing !== 'boolean' ||
      (d.issue !== null && !playbackIssues.includes(d.issue))
    )
      return
    const host = user.id === this.room.hostId
    const matched = canPlay(user, this.room.media)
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
        user.followState === 'paused')
    )
      return
    const playing = matched && d.playing && user.followState === 'following'
    const now = Date.now()
    const clock = d.sample
    const playback = this.room.media.playback
    let sample: PlaybackSample | undefined
    if (
      !host &&
      playing &&
      clock &&
      playback &&
      playback.state === 'playing' &&
      Number.isSafeInteger(clock.position) &&
      clock.position >= 0 &&
      clock.position % 5 === 0 &&
      Number.isSafeInteger(clock.sequence) &&
      clock.sequence >= this.lastChange &&
      clock.sequence <= playback.sequence &&
      [-2, -1, 0, 1, 2].includes(clock.offset)
    ) {
      sample = {
        position: clock.position,
        sequence: clock.sequence,
        offset: clock.offset,
      }
    }
    const synchronized = !host && playing && !d.issue && this.hostPlaying(now)
    const old = this.feedback.get(user.id) ?? { playing: false }
    this.expire(user, old, now)
    const issue = d.issue ?? undefined
    // Only a playback command renews the host clock. A player diagnostic
    // can resolve a local error, but cannot repair a missing host sample.
    if (old.stale && !host) this.event('missing', user.clientId, 'recovered')
    if (old.issue !== issue) {
      if (old.issue)
        this.event(
          old.issue,
          user.clientId,
          synchronized ||
            (host && d.playing && !issue && !this.hostExpired(now))
            ? 'recovered'
            : 'unknown',
          old.issueSince === undefined
            ? undefined
            : { elapsed: Math.max(0, Date.now() - old.issueSince) },
        )
      if (issue) this.event(issue, user.clientId, 'started')
    }
    let resumeFrom =
      user.followState === 'paused' || user.followState === 'offline'
        ? undefined
        : old.resumeFrom
    if (resumeFrom !== undefined && synchronized) {
      this.event('resumed', user.clientId, null, {
        elapsed: Math.max(0, now - resumeFrom),
      })
      resumeFrom = undefined
    }
    this.feedback.set(user.id, {
      at: now,
      ...(sample && { sample }),
      stale: host && old.stale,
      playing,
      issue,
      resumeFrom,
      issueSince:
        issue === undefined
          ? undefined
          : old.issue === issue
            ? old.issueSince
            : now,
    })
    if (synchronized) this.event('together', user.clientId)
  }
  report(user: User, d: Exclude<Diagnostic, { kind: 'receive' }>) {
    if (d.kind === 'player') return this.player(user, d)
    if (d.kind === 'stream') {
      const f = this.feedback.get(user.id)
      if (
        this.room.media.source?.kind !== 'online' ||
        this.room.media.source.provider.id !== 'bilibili' ||
        f?.issue !== 'playError' ||
        canPlay(user, this.room.media) ||
        f.recovery === d.state
      )
        return
      if (
        d.state !== 'refreshing' &&
        d.state !== 'decoding' &&
        d.state !== 'retry'
      )
        return
      if (d.state === 'refreshing' && f.recovery === 'retry') {
        f.manual = true
        this.event('manualRetry', user.clientId, null, { source: 'bilibili' })
      }
      const error = d.error
      if (
        error === 'network' ||
        error === 'decode' ||
        error === 'format' ||
        error === 'noProgress' ||
        error === 'frameTimeout'
      )
        f.error = error
      f.at = Date.now()
      f.recovery = d.state
      if (d.state !== 'refreshing')
        this.event(
          d.state === 'retry' ? 'retry' : 'address',
          user.clientId,
          null,
          f.error ? { error: f.error } : undefined,
        )
      return
    }
  }
  private memberExpired(user: User, at: number | undefined, now: number) {
    return (
      this.playingSince !== undefined &&
      canPlay(user, this.room.media) &&
      user.followState !== 'paused' &&
      now - Math.max(this.playingSince, at ?? 0) >= memberTimeout
    )
  }
  // A late sample must not turn an unobserved interval into a recovery.
  private expire(
    user: User,
    f: Feedback,
    now: number,
    playback = this.room.media.playback,
  ) {
    if (f.stale || user.playbackStatus === 'failed') return
    if (user.id === this.room.hostId) {
      if (
        (this.playingSince === undefined && this.waitingAt === undefined) ||
        !this.hostExpired(now, playback)
      )
        return
    } else if (!this.memberExpired(user, f.at, now)) return

    if (f.issue) this.event(f.issue, user.clientId, 'unknown')
    f.issue = undefined
    f.issueSince = undefined
    f.resumeFrom = undefined
    f.stale = true
    this.event('missing', user.clientId, 'started')
  }
  tick(now: number) {
    const room = this.room
    for (const user of room.users) {
      // A failed decoder suspends heartbeats until the next decoded frame.
      if (user.playbackStatus === 'failed') continue
      const f = this.feedback.get(user.id) ?? { playing: false }
      if (
        user.id === room.hostId &&
        this.waitingAt &&
        now - this.waitingAt >= 2000 &&
        !f.issue &&
        !f.stale
      ) {
        f.issue = 'buffering'
        f.issueSince = this.waitingAt
        this.event('buffering', user.clientId, 'started')
      }
      this.expire(user, f, now)
      this.feedback.set(user.id, f)
    }
  }
  members(): LiveMember[] {
    const room = this.room
    const now = Date.now()
    return room.users.map(user => {
      const f = this.feedback.get(user.id)
      const host = room.hostId === user.id
      const ready = canPlay(user, room.media)
      // A read can precede the next sweep. Do not append timeline events here.
      const stale =
        !!f?.stale ||
        (host
          ? user.playbackStatus !== 'failed' && this.hostExpired(now)
          : this.memberExpired(user, f?.at, now))
      return {
        ...(f?.sample &&
          ready &&
          user.followState === 'following' &&
          !stale &&
          this.hostPlaying(now) &&
          f.at !== undefined &&
          now - f.at < memberTimeout && { sample: f.sample }),
        alias: this.alias(user.clientId),
        confirmed: !user.awaitingReceipt,
        name: user.username,
        host,
        ready,
        ...(!stale &&
          f?.issueSince !== undefined && { issueSince: f.issueSince }),
        ...(f?.recovery !== undefined && { recovery: f.recovery }),
        ...(f?.error !== undefined && { error: f.error }),
        mode: host
          ? ('host' as const)
          : ready
            ? (user.followState ?? 'following')
            : ('unmatched' as const),
        playing: f?.playing ?? false,
        ...(f?.at !== undefined && { feedback: f.at }),
        ...(!stale && f?.issue !== undefined && { issue: f.issue }),
        stale,
      }
    })
  }
}
