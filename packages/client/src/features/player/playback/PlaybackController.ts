import { PlaybackDiagnostics } from './PlaybackDiagnostics'
import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FileIdentity,
  FollowState,
  PlaybackCommand,
  PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { matchesRoomVideo } from '@/features/player/videoIdentity'
import { correction, targetTime } from './syncPolicy'

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>
const HEARTBEAT_MS = 2000
// Native controls can emit pause just before seeking. Coalesce that pair, not discrete seeks.
const NATIVE_PAUSE_GRACE_MS = 80

export class PlaybackController {
  private diagnostics: PlaybackDiagnostics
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

  constructor(
    private video: HTMLVideoElement,
    private identity: FileIdentity,
    private socket: RoomSocket,
    private onFollowState: (value: FollowState) => void,
  ) {
    this.diagnostics = new PlaybackDiagnostics(video)
  }

  start() {
    const video = this.video
    video.addEventListener('loadedmetadata', this.refresh)
    video.addEventListener('durationchange', this.refresh)
    video.addEventListener('play', this.onPlay)
    video.addEventListener('pause', this.onPause)
    video.addEventListener('seeking', this.onSeeking)
    video.addEventListener('seeked', this.onSeeked)
    video.addEventListener('error', this.onError)
    video.addEventListener('ratechange', this.onRate)
    video.addEventListener('waiting', this.onWaiting)
    video.addEventListener('playing', this.onPlaying)
    video.addEventListener('ended', this.onEnded)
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
      if (!this.host && this.joined() && this.publishedFollow)
        this.observe(this.publishedFollow)
    }, HEARTBEAT_MS)
    this.refresh()
  }

  dispose() {
    this.disposed = true
    this.unsubscribe?.()
    this.clearSeekWait()
    clearTimeout(this.pauseTimer)
    clearInterval(this.heartbeat)
    clearInterval(this.latencyTimer)
    const video = this.video
    video.removeEventListener('loadedmetadata', this.refresh)
    video.removeEventListener('durationchange', this.refresh)
    video.removeEventListener('play', this.onPlay)
    video.removeEventListener('pause', this.onPause)
    video.removeEventListener('seeking', this.onSeeking)
    video.removeEventListener('seeked', this.onSeeked)
    video.removeEventListener('error', this.onError)
    video.removeEventListener('ratechange', this.onRate)
    video.removeEventListener('waiting', this.onWaiting)
    video.removeEventListener('playing', this.onPlaying)
    video.removeEventListener('ended', this.onEnded)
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
      !matchesRoomVideo(this.identity, state.media.file) ||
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
    const matches = matchesRoomVideo(this.identity, media.file)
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
      if (!promoted)
        this.socket.emit('update_media', {
          file: this.identity,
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
      if (media.file || (changed && media.revision > 0)) this.pauseRemote()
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
        this.diagnostics.correct()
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
        if (this.disposed || this.host || request !== this.playRequest) return
        // A newer pause, seeking or source replacement can interrupt a pending
        // native play promise. It is not an autoplay permission failure.
        if (error instanceof DOMException && error.name === 'AbortError') return
        this.blocked = true
        this.publishFollowState()
      })
      // A policy rejection never changes paused or queues a native play event.
      if (video.paused) this.remotePlayEvents--
    }
  }

  private restoreHost(snapshot: PlaybackSnapshot) {
    const video = this.video
    const target = this.target(snapshot)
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
        () => this.finishPlay(flags),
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
    this.diagnostics.resetCorrections()
    if (this.disposed || !this.joined()) return
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media.file) || !media.playback) return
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

  private observe(follow: FollowState) {
    const { media } = useAppStore.getState()
    this.diagnostics.observe(
      this.sessionKey + ':' + media.revision,
      follow,
      media.playback,
      this.waiting,
    )
  }
  private publishFollowState = () => {
    if (this.disposed) return
    const state = useAppStore.getState()
    const follow: FollowState = !this.joined()
      ? 'offline'
      : !matchesRoomVideo(this.identity, state.media.file)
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
    if (!this.host && this.joined()) this.observe(follow)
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
    this.diagnostics.playing()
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
    if (this.remotePlayEvents > 0) this.remotePlayEvents--
    else if (!this.host) this.detached = true
    this.publishFollowState()
    if (!this.restoration) this.send('play')
  }
  private onPause = () => {
    this.clearSeekWait()
    this.waiting = false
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
    this.diagnostics.error()
    this.clearSeekWait()
    this.restoration = null
    clearTimeout(this.pauseTimer)
  }
  private onVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (this.host) this.send('heartbeat')
      else if (!this.detached && !this.blocked) this.resync()
    }
  }
}
