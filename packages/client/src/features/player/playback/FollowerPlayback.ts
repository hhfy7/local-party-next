import type { PlaybackSnapshot, RoomMedia } from '@local-party/shared'
import { isExternalSite } from '@local-party/shared/videoLinks'
import { correction, FollowPolicy } from './syncPolicy'

// Only the follower needs to distinguish native events caused by the room
// from local controls. Several remote commands can precede their DOM events.
export class FollowerPlayback {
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
    return this.policy.status(waiting)
  }

  // A source replacement discards queued media events. Reconnecting to the
  // same element only invalidates old promises, not its native event queue.
  resetSource() {
    this.invalidate()
    this.pendingSeek = null
    this.pendingPauses = this.pendingPlays = 0
  }

  invalidate() {
    this.playRequest++
    this.policy.resetCursor()
  }

  sync(media: RoomMedia, matches: boolean, target: number | null) {
    const changed = this.revision !== media.revision
    this.revision = media.revision
    if (!matches) {
      this.setRate(1)
      if (media.source || (changed && media.revision > 0)) this.pause()
      this.policy.catchUp()
      return
    }
    const snapshot = media.playback
    if (!snapshot) return
    const decision = this.policy.next(snapshot)
    if (!decision) return
    if (decision === 'hold') {
      this.setRate(snapshot.rate)
      if (target === null) this.policy.resetCursor()
      else this.alignPosition(target, this.policy.consumePausedSeek())
      return
    }
    if (target === null) return this.prepare(snapshot)
    if (decision === 'correct' && !this.video.paused) {
      // Let the decoder land on the requested frame before correcting drift.
      if (this.video.seeking) return this.setRate(snapshot.rate)
      const direct =
        media.source?.kind === 'online' &&
        isExternalSite(media.source.provider.id)
      this.correct(
        target,
        snapshot.rate,
        this.appliedRate === snapshot.rate ? 'steady' : 'adjusting',
        direct ? this.video.duration : undefined,
      )
    } else this.apply(snapshot, target)
  }

  catchUp(snapshot: PlaybackSnapshot, target: number | null) {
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

  private alignPosition(target: number, explicitSeek = false) {
    const time = Math.min(this.video.duration, this.policy.pausedAt ?? target)
    if (Math.abs(this.video.currentTime - time) > (explicitSeek ? 0 : 0.15))
      this.seek(time)
  }

  private correct(
    target: number,
    rate: number,
    phase: 'startup' | 'adjusting' | 'steady',
    directDuration?: number,
  ) {
    const change = correction(
      this.video.currentTime,
      target,
      rate,
      phase,
      directDuration,
    )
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
      this.alignPosition(target, snapshot.kind === 'seek')
    }
    if (snapshot.state !== 'playing') return this.pause()
    this.play()
  }

  private play(mutedRetry = false) {
    if (!this.video.paused) return
    const request = ++this.playRequest
    this.pendingPlays++
    void this.video.play().catch((error: unknown) => {
      if (
        request !== this.playRequest ||
        this.state !== 'following' ||
        this.video.error
      )
        return
      if (mutedRetry) this.video.muted = false
      if (!(error instanceof DOMException && error.name === 'NotAllowedError'))
        return
      if (!mutedRetry && !this.video.muted) {
        this.video.muted = true
        return this.play(true)
      }
      this.policy.block()
      this.notify()
    })
    // A policy rejection never queues a native play event.
    if (this.video.paused) this.pendingPlays--
  }

  private pause() {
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
