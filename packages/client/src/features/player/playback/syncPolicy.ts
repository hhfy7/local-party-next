import type { PlaybackSnapshot } from '@local-party/shared'

export interface PlaybackPosition {
  timestamp: number
  rate: number
  playing: boolean
}

export function targetTime(
  snapshot: PlaybackSnapshot,
  receivedAt: number,
  now: number,
  latencyMs: number,
  duration: number,
) {
  const elapsed =
    snapshot.state !== 'playing'
      ? 0
      : Math.max(0, now - receivedAt + latencyMs) / 1000
  return Math.max(
    0,
    Math.min(
      snapshot.timestamp + elapsed * snapshot.rate,
      Number.isFinite(duration) ? duration : Infinity,
    ),
  )
}

export const HEARTBEAT_MS = 2000

export type Correction =
  { type: 'rate'; rate: number } | { type: 'seek'; time: number }

export function correction(
  current: number,
  target: number,
  baseRate = 1,
  phase: 'startup' | 'adjusting' | 'steady' = 'steady',
): Correction {
  const drift = target - current
  const starting = phase === 'startup'
  if (Math.abs(drift) > (starting ? 0.25 : 1.5))
    return { type: 'seek', time: target }
  // Leave steady playback alone for minor jitter. Once correcting, finish
  // the adjustment even if the next heartbeat arrives early.
  if (Math.abs(drift) < (phase === 'steady' ? 0.2 : 0.05))
    return { type: 'rate', rate: baseRate }
  // Seeking a short distance on resume discards the already decoded frame.
  // Spread the correction over a heartbeat, capped at 4% of the base rate.
  const limit = baseRate * 0.04
  const change = drift / (HEARTBEAT_MS / 1000)
  return {
    type: 'rate',
    rate: baseRate + Math.max(-limit, Math.min(limit, change)),
  }
}

// A temporary pause freezes the frame, not the room clock. Only a new
// host seek moves that frame, even if its first delivery is on reconnect.
export class FollowPolicy {
  private revision = -1
  private sequence = -1
  private lastSeekSequence = 0
  private intent: 'following' | 'blocked' | { pausedAt: number } = 'following'

  constructor(private readonly player: 'native' | 'youtube') {}

  get state() {
    return typeof this.intent === 'object' ? 'paused' : this.intent
  }

  get pausedAt() {
    return typeof this.intent === 'object' ? this.intent.pausedAt : null
  }

  pause(pausedAt: number, initial?: PlaybackSnapshot) {
    if (initial) {
      this.revision = initial.revision
      this.lastSeekSequence = initial.lastSeek?.sequence ?? 0
    }
    this.intent = { pausedAt }
  }
  block() {
    this.intent = 'blocked'
  }
  catchUp() {
    this.intent = 'following'
  }

  resetCursor() {
    this.sequence = -1
  }

  status(waiting: boolean) {
    return this.state === 'following' && waiting ? 'waiting' : this.state
  }

  next(snapshot: PlaybackSnapshot) {
    if (snapshot.revision < this.revision) return null
    if (this.revision !== snapshot.revision) {
      if (this.state === 'paused') this.catchUp()
      this.revision = snapshot.revision
      this.lastSeekSequence = 0
      this.resetCursor()
    }
    if (snapshot.sequence <= this.sequence) return null
    const initial = this.sequence < 0
    this.sequence = snapshot.sequence
    const { lastSeek } = snapshot
    const jumped = lastSeek && lastSeek.sequence > this.lastSeekSequence
    if (jumped) this.lastSeekSequence = lastSeek.sequence
    if (this.state === 'paused') {
      if (jumped) this.pause(lastSeek.timestamp)
      return 'hold'
    }
    if (this.state === 'blocked') {
      // A host pause does not grant browser permission. Keep the manual
      // follow action available without trying to play a paused room.
      if (this.player === 'native' && !jumped && snapshot.state === 'paused')
        return 'hold'
      // Only the viewer can grant initial YouTube playback permission.
      if (
        this.player === 'youtube' ||
        (!jumped && snapshot.state === 'playing')
      )
        return null
      this.catchUp()
      return 'apply'
    }
    if (jumped) return 'apply'
    return !initial &&
      snapshot.state === 'playing' &&
      (snapshot.kind === 'heartbeat' || snapshot.kind === 'rate')
      ? 'correct'
      : 'apply'
  }
}
