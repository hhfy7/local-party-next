import type { PlaybackSnapshot, RoomMedia } from '@local-party/shared'
import { correction, type PlaybackPosition } from './syncPolicy'

// Only the follower needs to distinguish native events caused by the room
// from local controls. Several remote commands can precede their DOM events.
export class FollowerPlayback {
  private revision = -1
  private sequence = -1
  private pendingSeek: number | null = null
  private pendingPauses = 0
  private pendingPlays = 0
  private appliedRate = 1
  private playRequest = 0
  private mode: 'following' | 'local' | 'blocked' = 'following'

  constructor(
    private video: HTMLVideoElement,
    private notify: () => void,
    private onCorrection: () => void,
  ) {}

  get state() {
    return this.mode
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
    this.sequence = -1
  }

  sync(media: RoomMedia, matches: boolean, target: number) {
    const changed = this.revision !== media.revision
    this.revision = media.revision
    if (changed) this.sequence = -1
    if (!matches) {
      this.setRate(1)
      if (media.source || (changed && media.revision > 0)) this.pause()
      this.mode = 'following'
      return
    }
    const snapshot = media.playback
    if (!snapshot || snapshot.sequence <= this.sequence) return
    const initial = this.sequence < 0
    this.sequence = snapshot.sequence
    if (this.mode !== 'following') return
    if (
      !initial &&
      (snapshot.kind === 'heartbeat' || snapshot.kind === 'rate') &&
      snapshot.state === 'playing' &&
      !this.video.paused
    ) {
      // Let the decoder land on the requested frame before correcting drift.
      if (this.video.seeking) return this.setRate(snapshot.rate)
      const change = correction(this.video.currentTime, target, snapshot.rate)
      if (change.type === 'rate') return this.setRate(change.rate)
      this.onCorrection()
      this.setRate(snapshot.rate)
      this.seek(change.time)
    } else this.apply(snapshot, target)
  }

  catchUp(snapshot: PlaybackSnapshot, target: number) {
    this.mode = 'following'
    this.apply(snapshot, target)
  }

  resumeLocal({ timestamp, rate, playing }: PlaybackPosition) {
    this.setRate(rate)
    this.seek(timestamp)
    if (playing) void this.video.play().catch(this.notify)
  }

  private apply(snapshot: PlaybackSnapshot, target: number) {
    this.setRate(snapshot.rate)
    if (Math.abs(this.video.currentTime - target) > 0.15) this.seek(target)
    if (snapshot.state !== 'playing') return this.pause()
    if (!this.video.paused) return
    const request = ++this.playRequest
    this.pendingPlays++
    void this.video.play().catch((error: unknown) => {
      if (
        request === this.playRequest &&
        this.mode === 'following' &&
        !this.video.error &&
        error instanceof DOMException &&
        error.name === 'NotAllowedError'
      ) {
        this.mode = 'blocked'
        this.notify()
      }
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
    this.pendingSeek = time
    this.video.currentTime = time
  }

  private setRate(rate: number) {
    this.appliedRate = rate
    this.video.playbackRate = rate
  }

  onPlay() {
    if (this.pendingPlays > 0) this.pendingPlays--
    else this.mode = 'local'
  }

  onPause() {
    if (this.pendingPauses > 0) this.pendingPauses--
    else if (!this.video.ended) this.mode = 'local'
  }

  onRateChange() {
    if (Math.abs(this.video.playbackRate - this.appliedRate) > 0.0001)
      this.mode = 'local'
  }

  onSeeking() {
    if (
      this.pendingSeek === null ||
      Math.abs(this.video.currentTime - this.pendingSeek) > 0.05
    )
      this.mode = 'local'
  }

  onSeeked() {
    this.pendingSeek = null
  }
}
