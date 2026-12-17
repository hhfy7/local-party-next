import type { PlaybackSnapshot, RoomMedia } from '@local-party/shared'
import { DriftRecovery } from './recovery'
import { correction, FollowPolicy } from './syncPolicy'

// Only the follower needs to distinguish native events caused by the room
// from local controls. Several remote commands can precede their DOM events.
export class FollowerPlayback {
  private drift = new DriftRecovery()
  private pendingPlay = false
  private authorizing = false

  get interrupted() {
    return this.drift.interrupted
  }

  private revision = -1
  private policy = new FollowPolicy('native')
  private pendingSeek: { time: number; at: number } | null = null
  private pendingPauses = 0
  private pendingPlays = 0
  private appliedRate = 1
  private playRequest = 0

  constructor(
    private video: HTMLVideoElement,
    private notify: () => void,
    private onCorrection: () => void,
  ) {}

  hold(snapshot: PlaybackSnapshot | null) {
    if (!snapshot) return
    // A new element has no private pause point. Hold the room's current
    // frame, ignoring earlier seeks but accepting the next one.
    this.policy.pause(snapshot.timestamp, snapshot)
  }

  get state() {
    return this.policy.state
  }

  status(waiting: boolean) {
    return this.authorizing ? 'blocked' : this.policy.status(waiting)
  }

  // A source replacement discards queued media events. Reconnecting to the
  // same element only invalidates old promises, not its native event queue.
  resetSource() {
    this.invalidate()
    this.pendingSeek = null
    this.pendingPauses = this.pendingPlays = 0
  }

  invalidate() {
    this.drift.reset()
    this.pendingPlay = false
    this.authorizing = false
    this.playRequest++
    this.policy.resetCursor()
  }

  sync(media: RoomMedia, matches: boolean, target: number | null) {
    const changed = this.revision !== media.revision
    this.revision = media.revision
    if (!matches) {
      this.drift.reset()
      this.setRate(1)
      if (media.source || (changed && media.revision > 0)) this.pause()
      this.policy.catchUp()
      return
    }
    const snapshot = media.playback
    if (!snapshot) return
    const decision = this.policy.next(snapshot)
    if (!decision) return
    if (
      decision !== 'correct' ||
      this.video.paused ||
      this.video.readyState < 3 ||
      document.hidden ||
      this.video.ended ||
      this.video.seeking
    )
      this.drift.reset()
    if (decision === 'hold') {
      this.setRate(snapshot.rate)
      if (target === null) this.policy.resetCursor()
      else this.alignPosition(target)
      return
    }
    if (target === null) return this.prepare(snapshot)
    if (decision === 'correct' && !this.video.paused) {
      // Let the decoder land on the requested frame before correcting drift.
      if (this.video.seeking) return this.setRate(snapshot.rate)
      this.correct(
        target,
        snapshot.rate,
        this.appliedRate === snapshot.rate ? 'steady' : 'adjusting',
      )
    } else this.apply(snapshot, target)
  }

  catchUp(snapshot: PlaybackSnapshot, target: number | null) {
    if (this.authorizing || (this.drift.interrupted && this.video.seeking))
      return
    this.authorizing =
      this.state === 'blocked' &&
      this.video.paused &&
      snapshot.state === 'playing'
    this.policy.catchUp()
    if (target === null) return this.prepare(snapshot)
    this.apply(snapshot, target)
  }

  // Some mobile browsers defer even metadata until play(). Start loading
  // without consuming the position we'll need once seeking is possible.
  private prepare(snapshot: PlaybackSnapshot) {
    this.policy.resetCursor()
    if (snapshot.state === 'playing') this.play()
    else this.pause()
  }

  private alignPosition(target: number) {
    const time = Math.min(this.video.duration, this.policy.pausedAt ?? target)
    if (Math.abs(this.video.currentTime - time) > 0.15) this.seek(time)
  }

  private correct(
    target: number,
    rate: number,
    phase: 'startup' | 'adjusting' | 'steady',
  ) {
    const change = correction(this.video.currentTime, target, rate, phase)
    if (
      phase !== 'startup' &&
      this.video.readyState >= 3 &&
      !document.hidden &&
      !this.video.ended
    )
      this.drift.observe(change.type === 'seek')
    if (change.type === 'rate') return this.setRate(change.rate)
    this.setRate(rate)
    if (phase !== 'startup') this.onCorrection()
    this.seek(change.time)
  }

  private apply(snapshot: PlaybackSnapshot, target: number) {
    if (
      snapshot.kind === 'play' &&
      snapshot.state === 'playing' &&
      this.video.paused
    )
      this.correct(target, snapshot.rate, 'startup')
    else {
      this.setRate(snapshot.rate)
      this.alignPosition(target)
    }
    if (snapshot.state !== 'playing') return this.pause()
    this.play()
  }

  private play(mutedRetry = false) {
    if (!this.video.paused || this.pendingPlay) return
    this.pendingPlay = true
    const request = ++this.playRequest
    this.pendingPlays++
    void this.video.play().then(
      () => {
        if (request !== this.playRequest) return
        this.pendingPlay = false
        if (this.authorizing) {
          this.authorizing = false
          this.notify()
        }
      },
      (error: unknown) => {
        if (request === this.playRequest) {
          this.pendingPlay = false
          this.authorizing = false
        }
        if (
          request !== this.playRequest ||
          this.state !== 'following' ||
          this.video.error
        )
          return
        if (mutedRetry) this.video.muted = false
        if (!(
          error instanceof DOMException && error.name === 'NotAllowedError'
        ))
          return
        if (!mutedRetry && !this.video.muted) {
          this.video.muted = true
          return this.play(true)
        }
        this.policy.block()
        this.notify()
      },
    )
    // A policy rejection never queues a native play event.
    if (this.video.paused) this.pendingPlays--
  }

  private pause() {
    this.pendingPlay = false
    this.authorizing = false
    this.playRequest++
    if (!this.video.paused) {
      this.pendingPauses++
      this.video.pause()
    }
  }

  private seek(time: number) {
    this.pendingSeek = { time, at: performance.now() }
    this.video.currentTime = time
  }

  private setRate(rate: number) {
    this.appliedRate = rate
    this.video.playbackRate = rate
  }

  consumeRemotePlay() {
    if (!this.pendingPlays) return false
    this.pendingPlays--
    return true
  }

  onPause() {
    this.pendingPlay = false
    this.authorizing = false
    this.drift.reset()
    if (this.pendingPauses > 0) this.pendingPauses--
    else if (
      !this.video.ended &&
      this.video.paused &&
      this.state === 'following'
    )
      this.policy.pause(this.video.currentTime)
  }

  onRateChange() {
    if (Math.abs(this.video.playbackRate - this.appliedRate) > 0.0001)
      this.video.playbackRate = this.appliedRate
  }

  onSeeking(target: number) {
    const pending = this.pendingSeek
    if (!pending) return this.alignPosition(target)
    // The media clock can be ahead when the queued event reaches the main
    // thread. Only accept movement possible since this controller's seek.
    const elapsed = this.video.paused
      ? 0
      : (performance.now() - pending.at) / 1000
    const movement = this.video.currentTime - pending.time
    if (movement < -0.05 || movement > elapsed * this.video.playbackRate + 0.05)
      this.alignPosition(target)
  }

  onSeeked() {
    // An earlier seeked event can still be queued when the next seek starts.
    if (!this.video.seeking) this.pendingSeek = null
  }
}
