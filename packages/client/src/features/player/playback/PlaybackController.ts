import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FollowState,
  PlaybackCommand,
  PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import {
  matchesRoomVideo,
  type PlaybackIdentity,
} from '@/features/player/videoIdentity'
import { StreamRecovery, type StreamStatus } from './StreamRecovery'
import { HEARTBEAT_MS, type PlaybackPosition } from './syncPolicy'
import { PlaybackClock } from './PlaybackClock'
import { FollowerPlayback } from './FollowerPlayback'
import { HostPlayback, type SessionChange } from './HostPlayback'

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>
// Native controls can emit pause just before seeking. Coalesce that pair, not discrete seeks.
const NATIVE_PAUSE_GRACE_MS = 80

export class PlaybackController {
  private disposed = false
  private sessionKey = ''
  private isHost = false
  private readonly host: HostPlayback
  private readonly follower: FollowerPlayback
  private readonly clock = new PlaybackClock()
  private publishedFollow: FollowState | null = null
  private waiting = false
  private seekWaitTimer?: ReturnType<typeof setTimeout>
  private pauseTimer?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private stream?: StreamRecovery
  private resume: PlaybackPosition | null = null
  private playIntent: boolean | null = null

  constructor(
    private video: HTMLVideoElement,
    private identity: PlaybackIdentity,
    private socket: RoomSocket,
    private onFollowState: (value: FollowState) => void,
    onStreamStatus: (value: StreamStatus) => void,
  ) {
    this.host = new HostPlayback(video, () => {
      this.send('restore')
      this.publishFollowState()
    })
    this.follower = new FollowerPlayback(video, this.publishFollowState)
    if (identity.kind === 'online')
      this.stream = new StreamRecovery(video, identity, socket, onStreamStatus)
  }

  retryStream = () => this.stream?.retry()

  private onMediaLoaded = () => {
    this.stream?.loaded()
    this.refresh()
  }

  start() {
    const video = this.video
    video.addEventListener('loadedmetadata', this.onMediaLoaded)
    video.addEventListener('loadeddata', this.onMediaLoaded)
    video.addEventListener('canplay', this.onMediaLoaded)
    video.addEventListener('durationchange', this.refresh)
    video.addEventListener('error', this.onError)
    for (const name of Object.keys(this.playbackEvents))
      video.addEventListener(name, this.handlePlayback)

    document.addEventListener('visibilitychange', this.onVisibility)
    this.unsubscribe = useAppStore.subscribe((state, previous) => {
      if (state.media.revision !== previous.media.revision)
        this.publishedFollow = null
      if (
        state.media !== previous.media ||
        state.currentUser?.id !== previous.currentUser?.id ||
        state.hostId !== previous.hostId ||
        state.connected !== previous.connected
      )
        this.refresh()
    })
    this.heartbeat = setInterval(() => {
      if (!video.paused && !video.seeking) this.send('heartbeat')
    }, HEARTBEAT_MS)
    if (video.error) this.onError()
    else this.refresh()
  }

  dispose() {
    this.disposed = true
    this.host.cancel()
    this.follower.resetSource()
    this.stream?.dispose()
    this.unsubscribe?.()
    this.clearSeekWait()
    clearTimeout(this.pauseTimer)
    clearInterval(this.heartbeat)
    this.clock.stop()
    const video = this.video
    video.removeEventListener('loadedmetadata', this.onMediaLoaded)
    video.removeEventListener('loadeddata', this.onMediaLoaded)
    video.removeEventListener('canplay', this.onMediaLoaded)
    video.removeEventListener('durationchange', this.refresh)
    video.removeEventListener('error', this.onError)
    for (const name of Object.keys(this.playbackEvents))
      video.removeEventListener(name, this.handlePlayback)

    document.removeEventListener('visibilitychange', this.onVisibility)
    video.playbackRate = 1
  }

  private joined() {
    const state = useAppStore.getState()
    return (
      this.socket.connected &&
      state.connected &&
      state.currentUser?.id === this.socket.id
    )
  }

  private send(kind: PlaybackCommand['kind']) {
    const state = useAppStore.getState()
    if (
      this.disposed ||
      !this.joined() ||
      state.hostId !== this.socket.id ||
      this.host.pending ||
      this.video.error ||
      this.stream?.suspended ||
      !state.media.playback ||
      !matchesRoomVideo(this.identity, state.media) ||
      !Number.isFinite(this.video.currentTime)
    )
      return
    const status = this.video.ended
      ? 'ended'
      : this.video.paused
        ? 'paused'
        : this.waiting
          ? 'waiting'
          : 'playing'
    this.socket.emit(
      'playback_command',
      this.clock.command(
        state.media.playback,
        kind,
        status,
        this.video.currentTime,
        this.video.playbackRate,
      ),
    )
  }

  private refresh = () => {
    if (
      this.disposed ||
      this.video.error ||
      this.stream?.suspended ||
      this.video.readyState < 1 ||
      !Number.isFinite(this.video.duration)
    )
      return
    if (!this.joined()) {
      this.clock.stop()
      this.publishFollowState()
      return
    }
    const { media, hostId } = useAppStore.getState()
    const matches = matchesRoomVideo(this.identity, media)
    if (this.stream && !matches) return
    this.stream?.ready()
    const change = this.updateSession(hostId === this.socket.id)
    if (this.resume && media.playback) {
      const saved = this.resume
      this.resume = null
      this.waiting = false
      if (this.isHost && change !== 'promotion') return this.host.restore(saved)
      if (!this.isHost && this.follower.state === 'local') {
        this.follower.resumeLocal(saved)
        return this.publishFollowState()
      }
    }
    const target = media.playback ? this.target(media.playback) : 0
    if (this.isHost) this.host.sync(media, matches, target, change)
    else this.follower.sync(media, matches, target)
    this.publishFollowState()
  }

  private updateSession(host: boolean): SessionChange {
    const key = `${this.socket.id}:${host}`
    if (key === this.sessionKey) return null
    const change = !this.sessionKey
      ? 'initial'
      : !this.isHost && host
        ? 'promotion'
        : 'reconnect'
    this.sessionKey = key
    this.isHost = host
    this.publishedFollow = null
    this.host.cancel()
    this.follower.invalidate()
    this.clock.start(this.socket)
    return change
  }

  private target(snapshot: PlaybackSnapshot) {
    return this.clock.target(
      snapshot,
      useAppStore.getState().playbackReceivedAt,
      this.video.duration,
    )
  }

  resync = () => {
    if (
      this.disposed ||
      !this.joined() ||
      this.video.error ||
      this.stream?.suspended
    )
      return
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media) || !media.playback) return
    if (hostId === this.socket.id)
      void this.video
        .play()
        .then(this.publishFollowState, this.publishFollowState)
    else {
      this.follower.catchUp(media.playback, this.target(media.playback))
      this.publishFollowState()
    }
  }

  private publishFollowState = () => {
    if (this.disposed) return
    const state = useAppStore.getState()
    const matches = matchesRoomVideo(this.identity, state.media)
    if (this.stream && !matches) return
    const waiting = this.waiting || state.media.playback?.state === 'waiting'
    const follow: FollowState = !this.joined()
      ? 'offline'
      : !matches
        ? 'unmatched'
        : this.isHost
          ? waiting && this.host.state === 'following'
            ? 'waiting'
            : this.host.state
          : this.follower.status(waiting)
    this.onFollowState(follow)
    if (!this.isHost && this.joined() && this.publishedFollow !== follow) {
      this.publishedFollow = follow
      this.socket.emit('update_follow_state', {
        revision: state.media.revision,
        status: follow,
      })
    }
  }

  private onRate = () => {
    if (this.isHost) this.send('rate')
    else {
      this.follower.onRateChange()
      this.publishFollowState()
    }
  }

  private clearSeekWait() {
    clearTimeout(this.seekWaitTimer)
    this.seekWaitTimer = undefined
  }

  private watchSeekData() {
    if (this.seekWaitTimer !== undefined || this.video.paused || this.waiting)
      return
    // Both decoders already have the target. Hold followers only if the host
    // still lacks playback data after a complete synchronization interval.
    this.seekWaitTimer = setTimeout(() => {
      this.seekWaitTimer = undefined
      if (!this.video.paused && this.video.readyState < 3) this.reportWaiting()
    }, HEARTBEAT_MS)
  }

  private onWaiting = () => {
    if (this.video.paused || this.video.readyState >= 3) return
    if (this.video.seeking || this.seekWaitTimer !== undefined)
      this.watchSeekData()
    else this.reportWaiting()
  }

  private reportWaiting() {
    this.waiting = true
    if (this.isHost) this.send('waiting')
    else this.publishFollowState()
  }

  private onPlaying = () => {
    this.clearSeekWait()
    this.waiting = false
    if (this.isHost) this.send('heartbeat')
    else this.publishFollowState()
  }

  private onEnded = () => {
    if (this.isHost) this.send('ended')
  }

  private onPlay = () => {
    clearTimeout(this.pauseTimer)
    this.playIntent = true
    if (this.isHost) {
      this.host.onPlay()
      this.send('play')
    } else this.follower.onPlay()
    this.publishFollowState()
  }

  private onPause = () => {
    this.clearSeekWait()
    this.waiting = false
    this.playIntent = false
    if (!this.isHost) {
      this.follower.onPause()
      return this.publishFollowState()
    }
    this.publishFollowState()
    if (this.host.pending) return this.host.onPause()
    clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => {
      if (this.video.paused && !this.video.ended) this.send('pause')
    }, NATIVE_PAUSE_GRACE_MS)
  }

  private onSeeking = () => {
    clearTimeout(this.pauseTimer)
    this.clearSeekWait()
    this.waiting = false
    if (this.isHost) this.send('seek')
    else {
      this.follower.onSeeking()
      this.publishFollowState()
    }
    this.watchSeekData()
  }

  private onSeeked = () => {
    if (this.video.paused || this.video.readyState >= 3) {
      this.clearSeekWait()
      this.waiting = false
    } else this.watchSeekData()
    if (this.isHost) this.host.onSeeked()
    else this.follower.onSeeked()
    this.publishFollowState()
  }

  private onError = () => {
    this.clearSeekWait()
    this.host.cancel()
    clearTimeout(this.pauseTimer)
    if (!this.stream) return
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media) || !media.playback) return

    // Browser error/emptied events can reset paused, rate and time. Capture
    // the intent once, including a seek whose target hasn't decoded yet.
    if (!this.resume) {
      const snapshot = media.playback
      const host = hostId === this.socket.id
      const loaded = this.video.readyState >= 1
      this.resume = {
        timestamp: loaded ? this.video.currentTime : snapshot.timestamp,
        rate: loaded ? this.video.playbackRate : snapshot.rate,
        playing: this.playIntent ?? (host && snapshot.state === 'playing'),
      }
      if (host && this.joined())
        this.socket.emit('playback_command', {
          revision: media.revision,
          kind: 'waiting',
          state: 'waiting',
          timestamp: this.resume.timestamp,
          rate: this.resume.rate,
        })
    }
    this.follower.resetSource()
    this.stream.failed()
  }

  private onVisibility = () => {
    this.clock.stop()
    if (document.visibilityState === 'visible' && this.joined()) {
      this.clock.start(this.socket)
      if (this.isHost) this.send('heartbeat')
      else if (this.follower.state === 'following') this.resync()
    }
  }

  private readonly playbackEvents: Record<string, () => void> = {
    play: this.onPlay,
    pause: this.onPause,
    seeking: this.onSeeking,
    seeked: this.onSeeked,
    ratechange: this.onRate,
    waiting: this.onWaiting,
    playing: this.onPlaying,
    ended: this.onEnded,
  }

  private handlePlayback = (event: Event) => {
    // Replacing src can enqueue pause, seeking and ratechange on its own.
    if (this.stream?.suspended || this.video.error) return
    this.playbackEvents[event.type]()
  }
}
