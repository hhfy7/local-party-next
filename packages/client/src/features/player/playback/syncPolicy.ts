import type { PlaybackSnapshot } from '@local-party/shared'

export function targetTime(
  snapshot: PlaybackSnapshot,
  receivedAt: number,
  now: number,
  latencyMs: number,
  duration: number,
) {
  const elapsed = snapshot.paused
    ? 0
    : Math.max(0, now - receivedAt + latencyMs) / 1000
  return Math.max(
    0,
    Math.min(
      snapshot.timestamp + elapsed,
      Number.isFinite(duration) ? duration : Infinity,
    ),
  )
}

export type Correction =
  { type: 'rate'; rate: number } | { type: 'seek'; time: number }

export function correction(current: number, target: number): Correction {
  const drift = target - current
  if (Math.abs(drift) > 1.5) return { type: 'seek', time: target }
  if (Math.abs(drift) < 0.2) return { type: 'rate', rate: 1 }
  // Small errors are corrected continuously rather than interrupting decoding with a seek.
  return { type: 'rate', rate: 1 + Math.sign(drift) * 0.04 }
}
