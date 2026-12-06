import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FileIdentity,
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
  private disposed = false
  private sessionKey = ''
  private host = false
  private lastRevision = -1
  private lastSequence = -1
  private lastDuration = -1
  private latencyMs = 0
  private pauseTimer?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private adoptRevision: number | null = null
  private restoration: { seek: boolean; play: boolean; pause: boolean } | null =
    null

  constructor(
    private video: HTMLVideoElement,
    private identity: FileIdentity,
    private socket: RoomSocket,
    private onManualPause: (value: boolean) => void,
  ) {}

  start() {
    const video = this.video
    video.addEventListener('loadedmetadata', this.refresh)
    video.addEventListener('durationchange', this.refresh)
    video.addEventListener('play', this.onPlay)
    video.addEventListener('pause', this.onPause)
    video.addEventListener('seeking', this.onSeeking)
    video.addEventListener('seeked', this.onSeeked)
    video.addEventListener('error', this.onError)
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
    this.refresh()
  }

  dispose() {
    this.disposed = true
    this.unsubscribe?.()
    clearTimeout(this.pauseTimer)
    clearInterval(this.heartbeat)
    const video = this.video
    video.removeEventListener('loadedmetadata', this.refresh)
    video.removeEventListener('durationchange', this.refresh)
    video.removeEventListener('play', this.onPlay)
    video.removeEventListener('pause', this.onPause)
    video.removeEventListener('seeking', this.onSeeking)
    video.removeEventListener('seeked', this.onSeeked)
    video.removeEventListener('error', this.onError)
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
      paused: this.video.paused,
    })
  }

  private measureLatency() {
    const start = performance.now()
    void this.socket
      .timeout(2000)
      .emitWithAck('measure_latency')
      .then(
        () => {
          if (!this.disposed)
            this.latencyMs = Math.min(1000, (performance.now() - start) / 2)
        },
        () => {},
      )
  }

  private refresh = () => {
    if (
      this.disposed ||
      !this.joined() ||
      this.video.readyState < 1 ||
      !Number.isFinite(this.video.duration)
    )
      return
    const state = useAppStore.getState()
    const { media } = state
    const host = state.hostId === this.socket.id
    const sessionKey = `${this.socket.id}:${host}`
    const newSession = sessionKey !== this.sessionKey
    const first = !this.sessionKey
    const promoted = !first && !this.host && host
    if (newSession) {
      this.sessionKey = sessionKey
      this.host = host
      this.lastSequence = -1
      this.restoration = null
      this.video.playbackRate = 1
      this.measureLatency()
    }
    const matches = matchesRoomVideo(this.identity, media.file)
    if (newSession || this.lastDuration !== this.video.duration) {
      this.lastDuration = this.video.duration
      // Initial host selection restores a matching room snapshot; a different film starts at zero.
      // Rejoining with an already mounted video or becoming host adopts the actual local state.
      if (host && newSession) {
        if (first && matches && media.playback) this.restoreHost(media.playback)
        else if (first) {
          this.video.pause()
          if (this.video.currentTime !== 0) this.video.currentTime = 0
        } else this.adoptRevision = media.revision + (promoted ? 1 : 0)
      }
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
        this.send('restore')
      }
      this.updateManualPause()
      return
    }
    const changed = this.lastRevision !== media.revision
    this.lastRevision = media.revision
    if (changed) this.lastSequence = -1
    if (!matches) {
      this.video.playbackRate = 1
      if (media.file || (changed && media.revision > 0)) this.video.pause()
      this.onManualPause(false)
      return
    }
    const snapshot = media.playback
    if (!snapshot || snapshot.sequence <= this.lastSequence) return
    const initial = newSession || changed || this.lastSequence < 0
    this.lastSequence = snapshot.sequence
    if (!initial && snapshot.kind === 'heartbeat') {
      if (!this.video.paused && !this.video.seeking && !snapshot.paused) {
        const change = correction(this.video.currentTime, this.target(snapshot))
        if (change.type === 'seek') {
          this.video.playbackRate = 1
          this.video.currentTime = change.time
        } else this.video.playbackRate = change.rate
      }
    } else this.apply(snapshot)
    this.updateManualPause()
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
    video.playbackRate = 1
    if (Math.abs(video.currentTime - target) > 0.15) video.currentTime = target
    if (snapshot.paused) video.pause()
    else if (video.paused)
      void video.play().then(this.updateManualPause, this.updateManualPause)
  }

  private restoreHost(snapshot: PlaybackSnapshot) {
    const video = this.video
    const target = this.target(snapshot)
    const flags = {
      seek: Math.abs(video.currentTime - target) > 0.15,
      play: !snapshot.paused && video.paused,
      pause: snapshot.paused && !video.paused,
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
    this.updateManualPause()
  }

  resync = () => {
    if (this.disposed || !this.joined()) return
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media.file) || !media.playback) return
    if (hostId === this.socket.id)
      void this.video
        .play()
        .then(this.updateManualPause, this.updateManualPause)
    else this.apply(media.playback)
  }

  private updateManualPause = () => {
    if (this.disposed) return
    const { media } = useAppStore.getState()
    this.onManualPause(
      !!media.playback &&
        matchesRoomVideo(this.identity, media.file) &&
        !media.playback.paused &&
        this.video.paused,
    )
  }
  private onPlay = () => {
    clearTimeout(this.pauseTimer)
    this.updateManualPause()
    if (!this.video.seeking && !this.restoration) this.send('play')
  }
  private onPause = () => {
    this.video.playbackRate = 1
    this.updateManualPause()
    if (this.restoration) {
      this.restoration.pause = false
      this.finishRestore()
      return
    }
    clearTimeout(this.pauseTimer)
    this.pauseTimer = setTimeout(() => {
      if (!this.video.seeking && this.video.paused) this.send('pause')
    }, NATIVE_PAUSE_GRACE_MS)
  }
  private onSeeking = () => clearTimeout(this.pauseTimer)
  private onSeeked = () => {
    if (this.restoration) {
      this.restoration.seek = false
      this.finishRestore()
    } else this.send('seek')
  }
  private onError = () => {
    this.restoration = null
    clearTimeout(this.pauseTimer)
  }
  private onVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (this.host) this.send('heartbeat')
      else if (!this.video.paused) this.resync()
    }
  }
}
