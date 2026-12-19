import type {
  FollowState,
  PlaybackIssue,
  PlaybackSnapshot,
  PlaybackSample,
} from '@local-party/shared'
import { report } from '@/features/room/diagnostics'

export class PlayerFeedback {
  private last = ''
  private sent = 0

  observe(
    expected: boolean,
    playing: boolean,
    issue: PlaybackIssue | null,
    revision?: number,
    clock?: { time: number; target: number; sequence: number },
  ) {
    const now = performance.now()
    const value = String(playing) + issue
    if (this.last === value && (!expected || now - this.sent < 30000)) return
    if (!this.last && !expected && !issue) return
    this.last = value
    this.sent = now
    let sample: PlaybackSample | undefined
    if (
      playing &&
      clock &&
      Number.isFinite(clock.time) &&
      clock.time >= 0 &&
      Number.isFinite(clock.target)
    ) {
      const delta = clock.time - clock.target
      sample = {
        sequence: clock.sequence,
        position: Math.round(clock.time / 5) * 5,
        offset:
          delta <= -3
            ? -2
            : delta <= -1
              ? -1
              : delta >= 3
                ? 2
                : delta >= 1
                  ? 1
                  : 0,
      }
    }
    report(
      { kind: 'player', playing, issue, ...(sample && { sample }) },
      revision,
    )
  }
}

export class PlaybackDiagnostics {
  private feedback = new PlayerFeedback()
  private corrections: number[] = []
  private waitingSince: number | undefined
  private wasPlaying = false
  private key = ''
  private lastSeek = -1
  private failed = false
  private video: HTMLVideoElement
  constructor(video: HTMLVideoElement) {
    this.video = video
    this.wasPlaying = !video.paused && video.readyState >= 3
  }

  error() {
    this.failed = true
    report({ kind: 'player', playing: false, issue: 'playError' })
  }
  playing() {
    if (this.failed) report({ kind: 'player', playing: true, issue: null })
    this.failed = false
    this.wasPlaying = true
    this.waitingSince = undefined
  }
  correct() {
    if (this.wasPlaying && this.waitingSince === undefined)
      this.corrections.push(performance.now())
  }
  resetCorrections() {
    this.corrections = []
  }
  observe(
    key: string,
    mode: FollowState,
    snapshot: PlaybackSnapshot | null,
    localWait: boolean,
    target?: number,
  ) {
    if (key !== this.key) {
      this.key = key
      this.feedback = new PlayerFeedback()
      this.waitingSince = undefined
      this.lastSeek = -1
      this.resetCorrections()
    }
    const video = this.video
    const now = performance.now()
    const expected =
      snapshot?.state === 'playing' &&
      !['paused', 'unmatched', 'offline'].includes(mode)
    if (
      !expected ||
      (snapshot?.kind === 'seek' && snapshot.sequence !== this.lastSeek)
    ) {
      this.resetCorrections()
      this.waitingSince = undefined
      if (snapshot) this.lastSeek = snapshot.sequence
    }
    if (
      expected &&
      localWait &&
      this.wasPlaying &&
      !video.seeking &&
      !video.paused
    ) {
      this.waitingSince ??= now
      this.resetCorrections()
    } else this.waitingSince = undefined
    const playing =
      !!expected &&
      mode === 'following' &&
      this.wasPlaying &&
      !video.paused &&
      !localWait &&
      !video.ended &&
      video.readyState >= 3
    this.corrections = this.corrections.filter(at => now - at <= 15000)
    const issue: PlaybackIssue | null = this.failed
      ? 'playError'
      : mode === 'blocked'
        ? 'blocked'
        : this.waitingSince !== undefined && now - this.waitingSince >= 2000
          ? 'buffering'
          : this.corrections.length >= 3 && mode === 'following'
            ? 'drift'
            : null
    this.feedback.observe(
      expected,
      playing,
      issue,
      snapshot?.revision,
      snapshot && target !== undefined && !video.seeking
        ? { time: video.currentTime, target, sequence: snapshot.sequence }
        : undefined,
    )
  }
}
