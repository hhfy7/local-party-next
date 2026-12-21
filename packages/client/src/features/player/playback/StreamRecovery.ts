import {
  isExternalSite,
  isDirectSite,
  versionFailure,
  versionUnverified,
} from '@local-party/shared/videoLinks'
import { directContentId } from '../directContentId'
import { hasVideoPicture } from '../localMedia'
import { needsBrowserFile } from '../browserMediaFile'
import { attachBrowserFile, attachHls } from '../externalPlayback'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  StreamError,
} from '@local-party/shared'
import type { Socket } from 'socket.io-client'
import { matchesRoomVideo, type OnlineSession } from '../videoIdentity'
import { report } from '@/features/room/diagnostics'
import { useAppStore } from '@/stores/useAppStore'

const NO_PROGRESS_MS = 15000

export type StreamStatus =
  | 'offline'
  | 'refreshing'
  | 'failed'
  | 'removed'
  | 'unverified'
  | 'decode'
  | null

// One automatic replacement per failure. At an episode boundary two
// consecutive CDN addresses can both fail before the very first frame.
export class StreamRecovery {
  private version: number
  private automatic = true
  private episodeStartup: boolean
  private startupTimer?: ReturnType<typeof setTimeout>
  private stableTimer?: ReturnType<typeof setTimeout>
  private status: StreamStatus = null
  private disposed = false
  private readonly lifetime = new AbortController()
  private loading: ReturnType<typeof setTimeout> | undefined
  private readySocket: string | undefined
  private sample: { time: number; buffered: number; at: number } | undefined
  private cause: StreamError | undefined

  constructor(
    private video: HTMLVideoElement,
    private session: OnlineSession,
    private socket: Socket<ServerToClientEvents, ClientToServerEvents>,
    private notify: (value: StreamStatus) => void,
  ) {
    this.version = session.initialStreamVersion
    this.episodeStartup = session.seriesStart !== undefined
  }

  get suspended() {
    return this.status !== null
  }

  get failureReported() {
    return (
      this.status === 'removed' ||
      this.status === 'unverified' ||
      this.status === 'decode'
    )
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
    this.lifetime.abort()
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
    const pendingHlsFrame =
      media.source?.kind === 'online' &&
      media.source.provider.id === 'hls' &&
      video.seeking
    const preload =
      host &&
      this.needsFrame &&
      video.networkState === HTMLMediaElement.NETWORK_LOADING
    if (
      this.suspended ||
      document.hidden ||
      video.ended ||
      video.error ||
      (video.paused && !preload && !pendingHlsFrame) ||
      (!host && !pendingHlsFrame && media.playback?.state !== 'playing') ||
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
    const now = performance.now()
    if (
      !this.sample ||
      time !== this.sample.time ||
      buffered > this.sample.buffered
    )
      this.sample = { time, buffered, at: now }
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
    if (status === 'refreshing') this.reportRecovery('refreshing')
    if (
      status === 'failed' ||
      status === 'removed' ||
      status === 'unverified' ||
      status === 'decode'
    ) {
      this.episodeStartup = false
      const {
        media: { source },
        currentUser,
      } = useAppStore.getState()
      // With no initial address the element cannot raise a media error.
      if (
        currentUser?.playbackStatus === 'loading' &&
        source?.kind === 'online' &&
        source.player === 'native' &&
        !source.stream.url &&
        this.current()
      )
        this.revokeReady()
      this.reportRecovery('retry')
    }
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
    if (this.automatic || this.suspended || this.needsFrame) return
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

  ready() {
    if (
      !this.current() ||
      this.suspended ||
      this.video.readyState < 2 ||
      !this.needsFrame
    )
      return
    const source = useAppStore.getState().media.source
    if (
      source?.kind === 'online' &&
      isExternalSite(source.provider.id) &&
      !hasVideoPicture(this.video)
    )
      return
    this.episodeStartup = false
    this.readySocket = this.socket.id
    this.socket.emit('online_ready', {
      revision: useAppStore.getState().media.revision,
      duration: this.video.duration,
    })
    this.watchStability()
  }

  private revokeReady() {
    this.socket.emit('online_ready', {
      revision: useAppStore.getState().media.revision,
      duration: null,
    })
  }

  failed(stalled: boolean, failure?: 'decode' | 'removed' | 'unverified') {
    if (this.suspended && !this.loading) return
    this.resetProgress()
    clearTimeout(this.stableTimer)
    this.readySocket = undefined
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
    if (this.automatic && code !== 3 && (!navigator.onLine || !this.current()))
      return this.setStatus('offline')
    if (!replacing && this.current()) this.revokeReady()
    if (failure) return this.setStatus(failure)
    // A cross-origin 403 surfaces as NETWORK or SRC_NOT_SUPPORTED. Keep
    // waiting through one delayed renewal, never retry a decoder error.
    if (replacing && this.episodeStartup && (code === 2 || code === 4)) {
      this.episodeStartup = false
      this.startupTimer = setTimeout(() => void this.replace(), 1500)
      return
    }
    const source = useAppStore.getState().media.source
    if (
      code === 3 &&
      source?.kind === 'online' &&
      isExternalSite(source.provider.id)
    )
      this.setStatus('decode')
    else if (!this.automatic || code === 3) this.setStatus('failed')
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
    const { revision, source: original } = useAppStore.getState().media
    if (
      original?.kind === 'online' &&
      original.player === 'native' &&
      isDirectSite(original.provider.id) &&
      !original.stream.contentId
    )
      return this.setStatus('unverified')
    try {
      const result = await this.socket
        .timeout(12000)
        .emitWithAck('refresh_stream', { revision, version: this.version })
      if (this.disposed) return
      if (!this.current() || connection !== this.socket.id)
        return this.setStatus('failed')
      if (!result.success) {
        if (result.error === versionFailure) return this.setStatus('removed')
        if (result.error === versionUnverified)
          return this.setStatus('unverified')
        return this.setStatus('failed')
      }
      if (result.stream.version <= this.version) return this.setStatus('failed')
      const { media } = useAppStore.getState()
      const { source } = media
      if (source?.kind === 'online' && isDirectSite(source.provider.id)) {
        const contentId = result.stream.contentId
        const actual =
          contentId &&
          (await directContentId(
            result.stream.url,
            this.lifetime.signal,
            contentId,
          ))
        if (this.disposed) return
        if (!this.current() || connection !== this.socket.id)
          return this.setStatus('offline')
        if (!actual) return this.setStatus('unverified')
        if (actual !== contentId) return this.setStatus('removed')
      }
      this.version = result.stream.version
      if (
        source?.kind === 'online' &&
        source.player === 'native' &&
        isExternalSite(source.provider.id) &&
        !source.stream.url
      ) {
        // This is the first verified address for this player. Let the normal
        // startup path handle paused frames and gesture-only mobile preload.
        this.setStatus(null)
        useAppStore.setState({
          media: {
            ...useAppStore.getState().media,
            source: { ...source, stream: result.stream },
          },
        })
        return
      }
      // Resolving a URL does not guarantee that the CDN will return any data.
      this.loading = setTimeout(() => {
        this.loading = undefined
        this.cause = 'frameTimeout'
        this.setStatus('failed')
      }, 15000)
      this.reportRecovery('decoding')
      if (source?.kind === 'online' && source.provider.id === 'hls')
        attachHls(this.video, result.stream.url, result.stream.contentId)
      else if (
        source?.kind === 'online' &&
        (source.provider.id === 'mp4' || source.provider.id === 'webm') &&
        (result.stream.contentId || needsBrowserFile(result.stream.url))
      )
        attachBrowserFile(
          this.video,
          result.stream.url,
          result.stream.contentId,
        )
      else this.video.src = result.stream.url
    } catch {
      if (!this.disposed) this.setStatus('failed')
    }
  }
}
