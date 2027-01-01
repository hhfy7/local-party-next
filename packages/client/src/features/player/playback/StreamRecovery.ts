import type {
  ClientToServerEvents,
  ServerToClientEvents,
  StreamError,
} from '@local-party/shared'
import type { Socket } from 'socket.io-client'
import { matchesRoomVideo, type OnlineSession } from '../videoIdentity'
import { bufferedSeconds } from './continuity'
import { report } from '@/features/room/diagnostics'
import { useAppStore } from '@/stores/useAppStore'

const NO_PROGRESS_MS = 15000
const STARTUP_RETRY_MS = 1500

export type StreamStatus = 'offline' | 'refreshing' | 'failed' | null

// A fresh address can point to the same unavailable CDN. Allow one delayed
// renewal before first playback, for single videos and series alike.
export class StreamRecovery {
  private version: number
  private automatic = true
  private startupRetryAvailable = true
  private startupTimer?: ReturnType<typeof setTimeout>
  private decoded = false
  private preloadUntil: number | undefined
  private preloadTimer: ReturnType<typeof setTimeout> | undefined
  private stableTimer?: ReturnType<typeof setTimeout>
  private status: StreamStatus = null
  private disposed = false
  private loading: ReturnType<typeof setTimeout> | undefined
  private readySocket: string | undefined
  private sample:
    { time: number; buffered: number; ahead: number; at: number } | undefined
  private cause: StreamError | undefined

  constructor(
    private video: HTMLVideoElement,
    private session: OnlineSession,
    private socket: Socket<ServerToClientEvents, ClientToServerEvents>,
    private notify: (value: StreamStatus) => void,
  ) {
    this.version = session.initialStreamVersion
  }

  get suspended() {
    return this.status !== null
  }

  get readyForPlayback() {
    return (
      !!this.readySocket &&
      this.readySocket === this.socket.id &&
      !this.suspended
    )
  }

  get needsFrame() {
    return this.readySocket !== this.socket.id
  }

  dispose() {
    this.disposed = true
    this.cancelPreload()
    clearTimeout(this.startupTimer)
    clearTimeout(this.loading)
    clearTimeout(this.stableTimer)
  }

  private current() {
    const { media, currentUser, connected } = useAppStore.getState()
    return (
      !this.disposed &&
      connected &&
      this.socket.connected &&
      currentUser?.id === this.socket.id &&
      matchesRoomVideo(this.session, media)
    )
  }

  resetProgress() {
    this.sample = undefined
  }

  // Sample on the existing heartbeat. No network probe or periodic diagnostics.
  checkProgress() {
    const video = this.video
    if (!navigator.onLine || !this.current()) {
      this.resetProgress()
      return false
    }
    if (this.status === 'offline') {
      this.revokeReady()
      void this.retry()
    }
    const { hostId, media } = useAppStore.getState()
    const host = hostId === this.socket.id
    const preload =
      host &&
      this.needsFrame &&
      video.networkState === HTMLMediaElement.NETWORK_LOADING
    if (
      this.suspended ||
      document.hidden ||
      video.ended ||
      video.error ||
      (video.paused && !preload) ||
      (!host && media.playback?.state !== 'playing') ||
      video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
    ) {
      this.resetProgress()
      return false
    }
    const time = video.currentTime
    const ranges = video.buffered
    let buffered = 0
    for (let i = 0; i < ranges.length; i++)
      buffered += ranges.end(i) - ranges.start(i)
    // Eviction behind the playhead can outweigh new data at the stall.
    // Compare media seconds independent of any rate correction.
    const ahead = bufferedSeconds(video, 1)
    const now = performance.now()
    if (
      !this.sample ||
      time !== this.sample.time ||
      buffered > this.sample.buffered ||
      ahead > this.sample.ahead
    )
      this.sample = { time, buffered, ahead, at: now }
    return now - this.sample.at >= NO_PROGRESS_MS
  }

  private reportRecovery(state: 'retry' | 'refreshing' | 'decoding') {
    if (!this.current()) return
    report(
      { kind: 'stream', state, ...(this.cause && { error: this.cause }) },
      useAppStore.getState().media.revision,
    )
  }

  private setStatus(status: StreamStatus) {
    if (this.status === status) return
    if (status === 'failed') this.startupRetryAvailable = false
    if (status === 'refreshing' || status === 'failed')
      this.reportRecovery(status === 'failed' ? 'retry' : 'refreshing')
    this.status = status
    if (
      !this.disposed &&
      matchesRoomVideo(this.session, useAppStore.getState().media)
    )
      this.notify(status)
  }

  // A decoded frame at zero can be followed by a failed seek to the resume point.
  // Do not authorize another automatic request until playback actually progresses.
  watchStability() {
    if (this.automatic || this.suspended || !this.decoded) return
    clearTimeout(this.stableTimer)
    const start = this.video.currentTime
    this.stableTimer = setTimeout(() => {
      if (
        !this.video.seeking &&
        this.video.readyState >= 2 &&
        (this.video.paused || this.video.currentTime > start)
      )
        this.automatic = true
    }, 5000)
  }

  private cancelPreload() {
    clearTimeout(this.preloadTimer)
    this.preloadTimer = undefined
  }

  ready(immediate = false) {
    if (
      !this.current() ||
      this.suspended ||
      this.video.readyState < 2 ||
      !Number.isFinite(this.video.duration) ||
      this.video.duration <= 0 ||
      !this.needsFrame
    )
      return
    if (!this.decoded) {
      // Address stability starts with decoding, independent of public readiness.
      this.decoded = true
      this.startupRetryAvailable = false
      this.watchStability()
    }
    // Only defer the public ready signal on initial paused preload. A click,
    // autoplay, slow mobile metadata or a replacement must not lose play intent.
    const { media } = useAppStore.getState()
    const video = this.video
    if (
      !immediate &&
      // The host publishes an initial restore before the slower peer's first frame.
      media.playback?.kind === 'restore' &&
      !media.playback.lastSeek &&
      media.playback.timestamp === 0 &&
      media.playback.state === 'paused' &&
      video.paused &&
      !video.seeking &&
      bufferedSeconds(video) <
        Math.min(5, (video.duration - video.currentTime) / video.playbackRate)
    ) {
      // A failed address or repeated progress events cannot restart this budget.
      const now = performance.now()
      this.preloadUntil ??= now + 6000
      if (now < this.preloadUntil) {
        if (!this.preloadTimer) {
          this.preloadTimer = setTimeout(() => {
            this.ready(true)
            this.preloadTimer = undefined
          }, this.preloadUntil - now)
        }
        return
      }
    }
    this.cancelPreload()
    this.preloadUntil = 0
    this.readySocket = this.socket.id
    this.socket.emit('online_ready', {
      revision: useAppStore.getState().media.revision,
      duration: this.video.duration,
    })
  }

  private revokeReady() {
    this.socket.emit('online_ready', {
      revision: useAppStore.getState().media.revision,
      duration: null,
    })
  }

  failed(stalled: boolean) {
    if (this.suspended && !this.loading) return
    this.resetProgress()
    clearTimeout(this.stableTimer)
    this.readySocket = undefined
    this.decoded = false
    this.cancelPreload()
    const replacing = !!this.loading
    clearTimeout(this.loading)
    this.loading = undefined
    const code = this.video.error?.code
    this.cause = stalled
      ? 'noProgress'
      : code === 2
        ? 'network'
        : code === 3
          ? 'decode'
          : code === 4
            ? 'format'
            : undefined
    if (
      code !== 3 &&
      (!navigator.onLine || (this.automatic && !this.current()))
    )
      return this.setStatus('offline')
    if (!replacing && this.current()) this.revokeReady()
    // A cross-origin 403 surfaces as NETWORK or SRC_NOT_SUPPORTED. Keep
    // waiting through one delayed renewal, never retry a decoder error.
    if (replacing && this.startupRetryAvailable && (code === 2 || code === 4)) {
      this.startupRetryAvailable = false
      this.startupTimer = setTimeout(
        () => void this.replace(),
        STARTUP_RETRY_MS,
      )
      return
    }
    if (!this.automatic || code === 3) this.setStatus('failed')
    else void this.retry()
  }

  loaded() {
    if (!this.loading || this.video.readyState < 2) return
    clearTimeout(this.loading)
    this.loading = undefined
    this.setStatus(null)
  }

  async retry() {
    if (this.status === 'refreshing') return
    return this.replace()
  }

  private async replace() {
    if (!navigator.onLine || !this.current()) return this.setStatus('offline')
    this.automatic = false
    this.setStatus('refreshing')
    const connection = this.socket.id
    const { revision } = useAppStore.getState().media
    try {
      const result = await this.socket
        .timeout(12000)
        .emitWithAck('refresh_stream', { revision, version: this.version })
      if (this.disposed) return
      // Connectivity can change while waiting for the refresh acknowledgement.
      // Resume on the existing heartbeat instead of spending a manual retry.
      if (!navigator.onLine) return this.setStatus('offline')
      if (
        !this.current() ||
        connection !== this.socket.id ||
        !result.success ||
        result.stream.version <= this.version
      )
        return this.setStatus('failed')
      this.version = result.stream.version
      // Resolving a URL does not guarantee that the CDN will return any data.
      this.loading = setTimeout(() => {
        this.loading = undefined
        this.cause = 'frameTimeout'
        this.setStatus(navigator.onLine ? 'failed' : 'offline')
      }, 15000)
      this.reportRecovery('decoding')
      this.video.src = result.stream.url
    } catch {
      if (!this.disposed)
        this.setStatus(navigator.onLine ? 'failed' : 'offline')
    }
  }
}
