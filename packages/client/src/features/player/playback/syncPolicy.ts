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

// User intent survives disconnection and buffering. Only an explicit catch-up
// or selecting another source cancels independent playback.
export class FollowPolicy {
  private revision = -1
  private sequence = -1
  private intent: 'following' | 'local' | 'blocked' = 'following'

  get state() {
    return this.intent
  }

  detach() {
    this.intent = 'local'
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
    return this.intent === 'following' && waiting ? 'waiting' : this.intent
  }

  next(snapshot: PlaybackSnapshot) {
    if (snapshot.revision < this.revision) return null
    if (this.revision !== snapshot.revision) {
      this.revision = snapshot.revision
      this.resetCursor()
    }
    if (snapshot.sequence <= this.sequence) return null
    const initial = this.sequence < 0
    this.sequence = snapshot.sequence
    if (this.intent !== 'following') return null
    return !initial &&
      snapshot.state === 'playing' &&
      (snapshot.kind === 'heartbeat' || snapshot.kind === 'rate')
      ? 'correct'
      : 'apply'
  }
}
