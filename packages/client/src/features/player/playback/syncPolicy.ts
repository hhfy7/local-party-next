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

export type Correction =
  { type: 'rate'; rate: number } | { type: 'seek'; time: number }

export function correction(
  current: number,
  target: number,
  baseRate = 1,
): Correction {
  const drift = target - current
  if (Math.abs(drift) > 1.5) return { type: 'seek', time: target }
  if (Math.abs(drift) < 0.2) return { type: 'rate', rate: baseRate }
  // Small errors are corrected continuously rather than interrupting decoding with a seek.
  return { type: 'rate', rate: baseRate * (1 + Math.sign(drift) * 0.04) }
}
