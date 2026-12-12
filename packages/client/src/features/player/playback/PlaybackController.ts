import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  MediaSource,
  FollowState,
  PlaybackCommand,
  PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { matchesRoomVideo } from '@/features/player/videoIdentity'
import { StreamRecovery, type StreamStatus } from './StreamRecovery'
import { correction, targetTime } from './syncPolicy'

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>
const HEARTBEAT_MS = 2000
// Native controls can emit pause just before seeking. Coalesce that pair, not discrete seeks.
const NATIVE_PAUSE_GRACE_MS = 80

export class PlaybackController {
  private disposed = false
  private sessionKey = ''
  private host = false
  private lastRevision = -1
  private lastSequence = -1
  private lastDuration = -1
  private latencyMs = 0
  private latencySampled = false
  private publishedFollow: FollowState | null = null
  private detached = false
  private blocked = false
  private waiting = false
  private remoteSeek: number | null = null
  private remotePauseEvents = 0
  private appliedRate = 1
  private remotePlayEvents = 0
  private playRequest = 0
  private latencyTimer?: ReturnType<typeof setInterval>
  private seekWaitTimer?: ReturnType<typeof setTimeout>
  private pauseTimer?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private adoptRevision: number | null = null
  private promotion = false
  private restoration: { seek: boolean; play: boolean; pause: boolean } | null =
    null

  private stream?: StreamRecovery
  private resume: { timestamp: number; rate: number; playing: boolean } | null =
    null
  private playIntent: boolean | null = null

  constructor(
    private video: HTMLVideoElement,
    private identity: MediaSource,
    private socket: RoomSocket,
    private onFollowState: (value: FollowState) => void,
    onStreamStatus: (value: StreamStatus) => void,
  ) {
    if (identity.kind === 'online')
      this.stream = new StreamRecovery(video, identity, socket, onStreamStatus)
  }

  retryStream = () => this.stream?.retry()

  private onMetadata = () => {
    this.stream?.metadata()
    this.refresh()
  }

  start() {
    const video = this.video
    video.addEventListener('loadedmetadata', this.onMetadata)
    video.addEventListener('loadeddata', this.refresh)
    video.addEventListener('durationchange', this.refresh)
    video.addEventListener('error', this.onError)
    for (const name of Object.keys(this.playbackEvents))
      video.addEventListener(name, this.handlePlayback)

    this.latencyTimer = setInterval(() => {
      if (this.joined()) this.measureLatency()
    }, 10000)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.unsubscribe = useAppStore.subscribe((state, previous) => {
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
    this.stream?.dispose()
    this.unsubscribe?.()
    this.clearSeekWait()
    clearTimeout(this.pauseTimer)
    clearInterval(this.heartbeat)
    clearInterval(this.latencyTimer)
    const video = this.video
    video.removeEventListener('loadedmetadata', this.onMetadata)
    video.removeEventListener('loadeddata', this.refresh)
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
      this.restoration ||
      this.stream?.suspended ||
      !matchesRoomVideo(this.identity, state.media) ||
      !Number.isFinite(this.video.currentTime)
    )
      return
    this.socket.emit('playback_command', {
      revision: state.media.revision,
      kind,
      timestamp: this.video.currentTime,
      rate: this.video.playbackRate,
      state: this.video.ended
        ? 'ended'
        : this.video.paused
          ? 'paused'
          : this.waiting
            ? 'waiting'
            : 'playing',
    })
  }

  private measureLatency() {
    const start = performance.now()
    void this.socket
      .timeout(2000)
      .emitWithAck('measure_latency')
      .then(
        () => {
          if (!this.disposed) {
            const sample = Math.min(1000, (performance.now() - start) / 2)
            this.latencyMs = this.latencySampled
              ? this.latencyMs * 0.75 + sample * 0.25
              : sample
            this.latencySampled = true
          }
        },
        () => {},
      )
  }

  private refresh = () => {
    if (
      this.disposed ||
      this.stream?.suspended ||
      this.video.readyState < 1 ||
      !Number.isFinite(this.video.duration)
    )
      return
    if (!this.joined()) {
      this.publishFollowState()
      return
    }
    const state = useAppStore.getState()
    const { media } = state
    if (this.stream && !matchesRoomVideo(this.identity, media)) return
    this.stream?.ready()
    const host = state.hostId === this.socket.id
    const sessionKey = `${this.socket.id}:${host}`
    const newSession = sessionKey !== this.sessionKey
    const first = !this.sessionKey
    const promoted = !first && !this.host && host
    if (newSession) {
      this.playRequest++
      this.sessionKey = sessionKey
      this.host = host
      this.lastSequence = -1
      this.publishedFollow = null
      this.latencySampled = false
      this.restoration = null
      if (!host) this.setRemoteRate(1)
      this.measureLatency()
    }
    if (this.resume && media.playback) {
      const saved = this.resume
      this.resume = null
      this.waiting = false
      this.lastSequence = -1
      if (host && !promoted) {
        this.adoptRevision = null
        this.restoreHost(
          {
            ...media.playback,
            timestamp: saved.timestamp,
            rate: saved.rate,
            state: saved.playing ? 'playing' : 'paused',
          },
          saved.timestamp,
        )
        return
      }
      if (this.detached && !host) {
        this.setRemoteRate(saved.rate)
        this.seekRemote(saved.timestamp)
        if (saved.playing) void this.video.play().catch(this.publishFollowState)
        this.publishFollowState()
        return
      }
    }
    const matches = matchesRoomVideo(this.identity, media)
    if (newSession || this.lastDuration !== this.video.duration) {
      this.lastDuration = this.video.duration
      // Initial host selection restores a matching room snapshot; a different film starts at zero.
      // Rejoining with an already mounted video adopts its actual local state.
      if (host && newSession) {
        if (first && matches && media.playback) this.restoreHost(media.playback)
        else if (first) {
          this.video.pause()
          if (this.video.currentTime !== 0) this.video.currentTime = 0
        } else {
          this.adoptRevision = media.revision + (promoted ? 1 : 0)
          this.promotion = promoted
        }
      }
      if (!promoted && this.identity.kind === 'file')
        this.socket.emit('update_media', {
          file: this.identity.file,
          duration: this.video.duration,
        })
    }
    if (host) {
      if (
        this.adoptRevision !== null &&
        matches &&
        media.revision >= this.adoptRevision
      ) {
        this.adoptRevision = null
        if (this.promotion && media.playback) this.restoreHost(media.playback)
        else this.send('restore')
        this.promotion = false
      }
      this.publishFollowState()
      return
    }
    const changed = this.lastRevision !== media.revision
    this.lastRevision = media.revision
    if (changed) this.lastSequence = -1
    if (!matches) {
      this.setRemoteRate(1)
      if (media.source || (changed && media.revision > 0)) this.pauseRemote()
      this.detached = false
      this.blocked = false
      this.publishFollowState()
      return
    }
    const snapshot = media.playback
    if (!snapshot || snapshot.sequence <= this.lastSequence) return
    const initial = newSession || changed || this.lastSequence < 0
    this.lastSequence = snapshot.sequence
    if (this.detached || this.blocked) {
      this.publishFollowState()
      return
    }
    if (
      !initial &&
      ['heartbeat', 'rate'].includes(snapshot.kind) &&
      snapshot.state === 'playing' &&
      !this.video.paused
    ) {
      // Let the decoder land on the requested frame before correcting drift.
      if (this.video.seeking) {
        this.setRemoteRate(snapshot.rate)
        this.publishFollowState()
        return
      }
      const change = correction(
        this.video.currentTime,
        this.target(snapshot),
        snapshot.rate,
      )
      if (change.type === 'seek') {
        this.setRemoteRate(snapshot.rate)
        this.seekRemote(change.time)
      } else this.setRemoteRate(change.rate)
    } else this.apply(snapshot)
    this.publishFollowState()
  }

  private target(snapshot: PlaybackSnapshot) {
    return targetTime(
      snapshot,
      useAppStore.getState().playbackReceivedAt,
      performance.now(),
      this.latencyMs,
      this.video.duration,
    )
  }

  private apply(snapshot: PlaybackSnapshot) {
    const video = this.video
    const target = this.target(snapshot)
    this.setRemoteRate(snapshot.rate)
    if (Math.abs(video.currentTime - target) > 0.15) this.seekRemote(target)
    if (snapshot.state !== 'playing') this.pauseRemote()
    else if (video.paused) {
      const request = ++this.playRequest
      this.remotePlayEvents++
      void video.play().then(this.publishFollowState, (error: unknown) => {
        if (
          this.disposed ||
          this.host ||
          request !== this.playRequest ||
          this.video.error
        )
          return
        // A source can fail before the browser dispatches its media error.
        if (
          !(error instanceof DOMException) ||
          error.name !== 'NotAllowedError'
        )
          return
        this.blocked = true
        this.publishFollowState()
      })
      // A policy rejection never changes paused or queues a native play event.
      if (video.paused) this.remotePlayEvents--
    }
  }

  private restoreHost(
    snapshot: PlaybackSnapshot,
    target = this.target(snapshot),
  ) {
    const video = this.video
    video.playbackRate = snapshot.rate
    const flags = {
      seek: Math.abs(video.currentTime - target) > 0.15,
      play: snapshot.state === 'playing' && video.paused,
      pause: snapshot.state !== 'playing' && !video.paused,
    }
    this.restoration = flags
    if (flags.seek) video.currentTime = target
    if (flags.pause) video.pause()
    if (flags.play)
      void video.play().then(
        () => this.finishPlay(flags),
        error => {
          if (this.restoration === flags && error?.name === 'NotAllowedError')
            this.blocked = true
          this.finishPlay(flags)
        },
      )
    this.finishRestore()
  }
  private finishPlay(flags: NonNullable<PlaybackController['restoration']>) {
    if (this.restoration !== flags || this.disposed) return
    flags.play = false
    this.finishRestore()
  }
  private finishRestore() {
    const flags = this.restoration
    if (!flags || flags.seek || flags.play || flags.pause) return
    this.restoration = null
    this.send('restore')
    this.publishFollowState()
  }

  resync = () => {
    if (this.disposed || !this.joined() || this.stream?.suspended) return
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media) || !media.playback) return
    if (hostId === this.socket.id)
      void this.video
        .play()
        .then(this.publishFollowState, this.publishFollowState)
    else {
      this.detached = false
      this.blocked = false
      this.apply(media.playback)
      this.publishFollowState()
    }
  }

  private publishFollowState = () => {
    if (this.disposed) return
    const state = useAppStore.getState()
    const follow: FollowState = !this.joined()
      ? 'offline'
      : !matchesRoomVideo(this.identity, state.media)
        ? 'unmatched'
        : this.detached
          ? 'local'
          : this.blocked
            ? 'blocked'
            : this.waiting || state.media.playback?.state === 'waiting'
              ? 'waiting'
              : 'following'
    this.onFollowState(follow)
    if (!this.host && this.joined() && this.publishedFollow !== follow) {
      this.publishedFollow = follow
      this.socket.emit('update_follow_state', follow)
    }
  }
  private seekRemote(time: number) {
    this.remoteSeek = time
    this.video.currentTime = time
  }
  private pauseRemote() {
    this.playRequest++
    if (!this.video.paused) {
      this.remotePauseEvents++
      this.video.pause()
    }
  }
  private setRemoteRate(rate: number) {
    this.appliedRate = rate
    this.video.playbackRate = rate
  }
  private onRate = () => {
    if (this.host) this.send('rate')
    else if (Math.abs(this.video.playbackRate - this.appliedRate) > 0.0001) {
      this.detached = true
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
    if (this.host) this.send('waiting')
    else this.publishFollowState()
  }
  private onPlaying = () => {
    this.clearSeekWait()
    this.waiting = false
    if (this.host) this.send('heartbeat')
    else this.publishFollowState()
  }
  private onEnded = () => {
    if (this.host) this.send('ended')
  }
  private onPlay = () => {
    clearTimeout(this.pauseTimer)
    this.playIntent = true
    if (this.host) this.blocked = false
    if (this.remotePlayEvents > 0) this.remotePlayEvents--
    else if (!this.host) this.detached = true
    this.publishFollowState()
    if (!this.restoration) this.send('play')
  }
  private onPause = () => {
    this.clearSeekWait()
    this.waiting = false
    this.playIntent = false
    if (this.remotePauseEvents > 0) this.remotePauseEvents--
    else if (!this.host && !this.video.ended) this.detached = true
    this.publishFollowState()
    if (this.restoration) {
      this.restoration.pause = false
      this.finishRestore()
      return
    }
    clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => {
      if (this.video.paused && !this.video.ended) this.send('pause')
    }, NATIVE_PAUSE_GRACE_MS)
  }
  private onSeeking = () => {
    clearTimeout(this.pauseTimer)
    this.clearSeekWait()
    this.waiting = false
    if (this.host) this.send('seek')
    this.watchSeekData()
    if (
      !this.host &&
      (this.remoteSeek === null ||
        Math.abs(this.video.currentTime - this.remoteSeek) > 0.05)
    ) {
      this.detached = true
      this.publishFollowState()
    }
  }
  private onSeeked = () => {
    if (this.video.paused || this.video.readyState >= 3) {
      this.clearSeekWait()
      this.waiting = false
    } else this.watchSeekData()
    if (this.restoration) {
      this.restoration.seek = false
      this.finishRestore()
    }
    this.remoteSeek = null
    this.publishFollowState()
  }
  private onError = () => {
    this.clearSeekWait()
    this.restoration = null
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
    this.playRequest++
    this.remotePauseEvents = this.remotePlayEvents = 0
    this.remoteSeek = null
    this.stream.failed()
  }
  private onVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (this.host) this.send('heartbeat')
      else if (!this.detached && !this.blocked) this.resync()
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
