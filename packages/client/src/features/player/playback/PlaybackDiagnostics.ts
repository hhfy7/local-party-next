import type {
  FollowState,
  PlaybackIssue,
  PlaybackSnapshot,
} from '@local-party/shared'
import { report } from '@/features/room/diagnostics'

export class PlaybackDiagnostics {
  private last = ''
  private sent = 0
  private corrections: number[] = []
  private waitingSince?: number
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
  ) {
    if (key !== this.key) {
      this.key = key
      this.last = ''
      this.waitingSince = undefined
      this.lastSeek = -1
      this.resetCorrections()
    }
    const video = this.video
    const now = performance.now()
    const expected =
      snapshot?.state === 'playing' &&
      !['local', 'unmatched', 'offline'].includes(mode)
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
    const value = String(playing) + issue
    if (this.last === value && (!expected || now - this.sent < 30000)) return
    if (!this.last && !expected && !issue) return
    this.last = value
    this.sent = now
    report({ kind: 'player', playing, issue }, snapshot?.revision)
  }
}
