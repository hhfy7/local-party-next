import {
  FOLLOW_REPORT_TTL_MS,
  PLAYBACK_SAMPLE_WINDOW_MS,
  type FollowDetail,
  type PlaybackSnapshot,
} from '@local-party/shared'
import { correctionRate } from './syncPolicy'

// Remaining wall seconds in this contiguous range, never across a hole.
export function bufferedSeconds(
  video: HTMLVideoElement,
  rate = video.playbackRate,
) {
  const { buffered, currentTime } = video
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= currentTime && currentTime < buffered.end(i))
      return (buffered.end(i) - currentTime) / rate
  }
  return 0
}

const MAX_LEAD = 12
const STABLE_MS = 2000

// Only for a running native online session. Explicit commands, first join,
// personal pauses and source replacement belong to the regular follow policy.
export class Continuity {
  private anchor?: { at: number; target: number; rate: number }
  private stalledAt: number | undefined
  private playingSince: number | undefined
  private recoveredAt: number | undefined
  private behindSince: number | undefined
  private closeSince: number | undefined
  private lag: number | undefined
  private lastGood = performance.now()
  private misses = 0
  private accelerating = false
  private localWait = false
  held = false
  roomPaused = false

  constructor(private video: HTMLVideoElement) {}

  get uncertain() {
    return (
      this.misses >= 2 ||
      performance.now() - this.lastGood >= FOLLOW_REPORT_TTL_MS
    )
  }

  detail(): FollowDetail | undefined {
    if (this.held) return { kind: 'waitingForHost' }
    if (this.uncertain) return { kind: 'checking' }
    if (this.lag !== undefined) return { kind: 'behind', seconds: this.lag }
    return undefined
  }

  localWaiting(waiting: boolean) {
    if (waiting) {
      this.accelerating = false
      this.closeSince = undefined
      this.recoveredAt = undefined
    } else if (this.localWait) this.recoveredAt = performance.now()
    this.localWait = waiting
  }

  // Do not keep a correction running while observations are missing. Once
  // depleted, the buffer must reach the entry threshold again.
  stopCorrection(faster: boolean) {
    if (this.uncertain) {
      this.resetLag()
      return true
    }
    if (faster && bufferedSeconds(this.video) < 2) {
      this.accelerating = false
      return true
    }
    return false
  }

  // Check on timeupdate too, so a long heartbeat interval cannot add another
  // several seconds at high playback rates.
  reachedLimit() {
    if (
      this.stalledAt === undefined ||
      this.held ||
      this.video.currentTime - this.stalledAt < MAX_LEAD
    )
      return false
    this.held = true
    return true
  }

  freeze(position: number) {
    this.stalledAt = position
    this.playingSince = undefined
    this.healthy()
    this.resetLag()
    this.reachedLimit()
  }

  private healthy() {
    this.lastGood = performance.now()
    this.misses = 0
  }
  private resetLag() {
    this.lag = this.behindSince = this.closeSince = undefined
    this.accelerating = false
  }
  private observeLag(gap: number, now: number) {
    if (gap >= 8) this.behindSince ??= now
    else this.behindSince = undefined
    if (gap <= 2 && this.video.readyState >= 3 && !this.localWait)
      this.closeSince ??= now
    else this.closeSince = undefined
    if (this.closeSince !== undefined && now - this.closeSince >= 4000)
      this.lag = undefined
    else if (
      this.lag !== undefined ||
      (this.behindSince !== undefined && now - this.behindSince >= 10000)
    )
      this.lag = Math.min(3600, Math.max(2, Math.round(gap / 2) * 2))
  }

  // Compare successive room observations, never the viewer's own progress.
  // A suspect sample becomes the next comparison point, not a correction.
  // This lets a consistent new baseline recover even without a clock probe.
  playing(snapshot: PlaybackSnapshot, target: number, timely?: boolean) {
    const now = performance.now()
    const { rate, kind } = snapshot
    const last = this.anchor
    const steady =
      kind === 'heartbeat' &&
      this.stalledAt === undefined &&
      !this.roomPaused &&
      last?.rate === rate
    this.anchor = { at: now, target, rate }
    if (
      steady &&
      (timely === false ||
        (timely === undefined &&
          Math.abs(now - last.at - (1000 * (target - last.target)) / rate) >
            PLAYBACK_SAMPLE_WINDOW_MS))
    ) {
      this.misses++
      this.resetLag()
      return rate
    }
    // A healthy start can correct small drift immediately. Only an actual
    // host stall needs the extra settling interval before adjusting again.
    if (this.stalledAt !== undefined) this.playingSince = now
    // A background tab can receive a fresh sample before its next timer tick.
    if (this.uncertain) this.resetLag()
    this.healthy()
    this.roomPaused = false
    this.stalledAt = undefined
    const video = this.video
    const gap = target - video.currentTime
    const settling =
      this.playingSince !== undefined && now - this.playingSince < STABLE_MS
    const starting = kind === 'play' && video.paused && !this.held
    if (this.held) {
      if (settling || gap < -0.5) return rate
      this.held = false
    }
    // Compare display thresholds at millisecond precision. Subtracting
    // fractional media timestamps can put an exact 8s just below the boundary.
    this.observeLag(Math.round(gap * 1000) / 1000, now)
    if (
      video.seeking ||
      (video.paused && !starting) ||
      this.localWait ||
      video.readyState < 3 ||
      settling ||
      (this.recoveredAt !== undefined && now - this.recoveredAt < STABLE_MS)
    ) {
      this.accelerating = false
      return rate
    }
    // The element still has the old rate when the host changes speed.
    const sameRate = last?.rate === rate
    const next = correctionRate(
      gap,
      rate,
      starting || (sameRate && video.playbackRate !== rate),
    )
    // A startup seek can supersede the previously requested rate.
    const continuing =
      sameRate && this.accelerating && video.playbackRate > rate
    this.accelerating =
      next > rate &&
      bufferedSeconds(video, continuing ? video.playbackRate : rate) >=
        (continuing ? 2 : 5)
    return next > rate && !this.accelerating ? rate : next
  }
}
