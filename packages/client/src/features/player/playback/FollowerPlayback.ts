import type { PlaybackSnapshot, RoomMedia } from '@local-party/shared'
import { Continuity } from './continuity'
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
  private continuity: Continuity | undefined
  private previous: PlaybackSnapshot | undefined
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

  get continuous() {
    return !!this.continuity
  }

  get uncertain() {
    return this.continuity?.uncertain ?? false
  }

  detail() {
    if (this.policy.state === 'following') return this.continuity?.detail()
    return undefined
  }

  status(waiting: boolean, hostWaiting = false) {
    return this.policy.status(
      waiting || !!this.continuity?.held || (hostWaiting && !this.continuity),
    )
  }

  localWaiting(waiting: boolean) {
    this.continuity?.localWaiting(waiting)
    if (waiting && this.continuity && this.previous)
      this.setRate(this.previous.rate)
  }

  checkProgress() {
    if (!this.continuity || !this.previous) return
    if (
      this.continuity.stopCorrection(this.appliedRate > this.previous.rate) &&
      this.appliedRate !== this.previous.rate
    )
      this.setRate(this.previous.rate)
    if (this.continuity.reachedLimit()) {
      this.pause()
      this.notify()
    }
  }

  private resetContinuity() {
    this.continuity = undefined
    this.previous = undefined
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
    this.resetContinuity()
  }

  sync(
    media: RoomMedia,
    matches: boolean,
    target: number | null,
    timely?: boolean,
    hostAvailable = true,
  ) {
    const changed = this.revision !== media.revision
    this.revision = media.revision
    if (changed || !matches) this.resetContinuity()
    if (!matches) {
      this.setRate(1)
      if (media.source || (changed && media.revision > 0)) this.pause()
      this.policy.catchUp()
      return
    }
    const snapshot = media.playback
    if (!snapshot) return
    const decision = this.policy.next(snapshot)
    // A freeze can arrive just before host_updated or the failed device
    // report. Re-evaluate availability even when the sequence is unchanged.
    if (
      !hostAvailable &&
      this.continuity &&
      snapshot.state === 'waiting' &&
      (decision || snapshot.sequence === this.previous?.sequence)
    ) {
      this.resetContinuity()
      this.setRate(snapshot.rate)
      return this.pause()
    }
    if (!decision) return
    if (decision === 'hold') {
      this.setRate(snapshot.rate)
      if (target === null) this.policy.resetCursor()
      else this.alignPosition(target, this.policy.consumePausedSeek())
      return
    }
    if (target === null) return this.prepare(snapshot)
    let startupRate: number | undefined
    if (media.source?.kind === 'online' && media.source.player === 'native') {
      const previous = this.previous
      this.previous = snapshot
      const sameRun =
        previous && previous.lastSeek?.sequence === snapshot.lastSeek?.sequence
      if (sameRun && this.continuity) {
        if (snapshot.state === 'waiting') {
          this.setRate(snapshot.rate)
          this.continuity.freeze(target)
          if (this.continuity.held) this.pause()
          return
        }
        if (
          snapshot.state === 'paused' &&
          snapshot.kind !== 'seek' &&
          snapshot.kind !== 'restore'
        ) {
          this.continuity = new Continuity(this.video)
          this.continuity.roomPaused = true
          this.setRate(snapshot.rate)
          return this.pause()
        }
        if (
          snapshot.state === 'playing' &&
          (decision === 'correct' || snapshot.kind === 'play')
        ) {
          this.setRate(this.continuity.playing(snapshot, target, timely))
          if (!this.continuity.held && this.video.paused && !this.video.ended)
            this.play()
          return
        }
      }
      this.continuity = undefined
      if (snapshot.state === 'playing') {
        this.continuity = new Continuity(this.video)
        startupRate = this.continuity.playing(snapshot, target)
      }
    }
    if (decision === 'correct' && !this.video.paused) {
      // After a manual rejoin keep the next ordinary sample soft as well.
      if (this.continuity) return this.setRate(snapshot.rate)
      // Let the decoder land on the requested frame before correcting drift.
      if (this.video.seeking) return this.setRate(snapshot.rate)
      this.correct(
        target,
        snapshot.rate,
        this.appliedRate === snapshot.rate ? 'steady' : 'adjusting',
      )
    } else this.apply(snapshot, target, startupRate)
  }

  catchUp(snapshot: PlaybackSnapshot, target: number | null) {
    this.resetContinuity()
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
    startupRate?: number,
  ) {
    const change = correction(this.video.currentTime, target, rate, phase)
    if (change.type === 'rate') return this.setRate(startupRate ?? change.rate)
    this.setRate(rate)
    if (phase !== 'startup') this.onCorrection()
    this.seek(change.time)
  }

  private apply(
    snapshot: PlaybackSnapshot,
    target: number,
    startupRate?: number,
  ) {
    if (
      snapshot.kind === 'play' &&
      snapshot.state === 'playing' &&
      this.video.paused
    )
      this.correct(target, snapshot.rate, 'startup', startupRate)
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
      this.resetContinuity()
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
    ) {
      this.resetContinuity()
      this.policy.pause(this.video.currentTime)
    }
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
