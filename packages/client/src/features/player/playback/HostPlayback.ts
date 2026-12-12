import type { RoomMedia } from '@local-party/shared'
import type { PlaybackPosition } from './syncPolicy'

export type SessionChange = 'initial' | 'reconnect' | 'promotion' | null

// Suppress outbound commands until the new host owns the correct revision
// and the browser has finished applying the requested playback position.
export class HostPlayback {
  private adoption: { revision: number; promoted: boolean } | null = null
  private restoring: { seek: boolean; play: boolean; pause: boolean } | null =
    null
  private blocked = false

  constructor(
    private video: HTMLVideoElement,
    private onRestored: () => void,
  ) {}

  get state() {
    return this.blocked ? 'blocked' : 'following'
  }

  get pending() {
    return !!(this.adoption || this.restoring)
  }

  cancel() {
    this.adoption = null
    this.restoring = null
    this.blocked = false
  }

  sync(
    media: RoomMedia,
    matches: boolean,
    target: number,
    change: SessionChange,
  ) {
    if (change === 'initial' && (!matches || !media.playback)) {
      this.video.pause()
      if (this.video.currentTime !== 0) this.video.currentTime = 0
      return
    }
    if (change === 'reconnect' || change === 'promotion') {
      const promoted = change === 'promotion'
      this.adoption = {
        revision: media.revision + (promoted ? 1 : 0),
        promoted,
      }
    }
    if (this.adoption) {
      if (!matches || media.revision < this.adoption.revision) return
      const { promoted } = this.adoption
      this.adoption = null
      // A reconnect keeps the host's mounted player. A promotion adopts the room.
      if (!promoted || !media.playback) return this.onRestored()
    } else if (change !== 'initial') return
    if (media.playback)
      this.restore({
        timestamp: target,
        rate: media.playback.rate,
        playing: media.playback.state === 'playing',
      })
  }

  restore({ timestamp, rate, playing }: PlaybackPosition) {
    const video = this.video
    video.playbackRate = rate
    const flags = {
      seek: Math.abs(video.currentTime - timestamp) > 0.15,
      play: playing && video.paused,
      pause: !playing && !video.paused,
    }
    this.restoring = flags
    if (flags.seek) video.currentTime = timestamp
    if (flags.pause) video.pause()
    if (flags.play) {
      const finish = (error?: unknown) => {
        if (this.restoring !== flags) return
        if (error instanceof DOMException && error.name === 'NotAllowedError')
          this.blocked = true
        flags.play = false
        this.finish()
      }
      void video.play().then(() => finish(), finish)
    }
    this.finish()
  }

  onPlay() {
    this.blocked = false
  }

  onPause() {
    if (!this.restoring) return
    this.restoring.pause = false
    this.finish()
  }

  onSeeked() {
    if (!this.restoring) return
    this.restoring.seek = false
    this.finish()
  }

  private finish() {
    const flags = this.restoring
    if (!flags || flags.seek || flags.play || flags.pause) return
    this.restoring = null
    this.onRestored()
  }
}
