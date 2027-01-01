import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  FollowState,
  PlaybackCommand,
  PlaybackSnapshot,
} from '@local-party/shared'
import { FOLLOW_REPORT_TTL_MS, followDetailKey } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import {
  matchesRoomVideo,
  type PlaybackIdentity,
} from '@/features/player/videoIdentity'
import { StreamRecovery, type StreamStatus } from './StreamRecovery'
import { PlaybackDiagnostics } from './PlaybackDiagnostics'
import { HEARTBEAT_MS, type PlaybackPosition } from './syncPolicy'
import { reconcileTabPlayback, saveTabPlayback } from './tabPlayback'
import { PlaybackClock } from './PlaybackClock'
import { FollowerPlayback } from './FollowerPlayback'
import { heldBaseRate, releaseRate } from './heldRate'
import { HostPlayback, type SessionChange } from './HostPlayback'

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>
// Native controls can emit pause just before seeking. Coalesce that pair, not discrete seeks.
const NATIVE_PAUSE_GRACE_MS = 80
const mediaEvents = [
  'loadedmetadata',
  'durationchange',
  'loadeddata',
  'canplay',
  'playing',
  'seeked',
]

export class PlaybackController {
  private disposed = false
  private sessionSocketId: string | undefined
  private isHost = false
  private diagnostics: PlaybackDiagnostics
  private readonly host: HostPlayback
  private readonly follower: FollowerPlayback
  private readonly clock = new PlaybackClock()
  private publishedFollow: FollowState | null = null
  private lastDetail = ''
  private detailAt = -Infinity
  private checkedAt = -Infinity
  private waiting = false
  private endedRate: number | undefined
  private seekWaitTimer: ReturnType<typeof setTimeout> | undefined
  private pauseTimer?: ReturnType<typeof setTimeout>
  private heartbeat?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private stream?: StreamRecovery
  private requestedPausedFrame = false
  private resume: PlaybackPosition | null = null
  private playIntent: boolean | null = null

  constructor(
    private video: HTMLVideoElement,
    private identity: PlaybackIdentity,
    private socket: RoomSocket,
    private onFollowState: (value: FollowState) => void,
    onStreamStatus: (value: StreamStatus) => void,
  ) {
    this.diagnostics = new PlaybackDiagnostics(video)
    this.host = new HostPlayback(video, () => {
      this.send('restore')
      this.publishFollowState()
    })
    this.follower = new FollowerPlayback(video, this.publishFollowState, () =>
      this.diagnostics.correct(),
    )
    if (identity.kind === 'online')
      this.stream = new StreamRecovery(video, identity, socket, onStreamStatus)
  }

  retryStream = () => this.stream?.retry()

  private onMediaLoaded = () => {
    if (this.hasMetadata()) this.stream?.loaded()
    this.refresh()
  }

  private onProgress = () => {
    if (this.stream?.needsFrame && this.hasMetadata()) this.stream.ready()
  }

  private onTimeUpdate = () => {
    if (!this.isHost && this.joined()) this.follower.checkProgress()
    if (this.stream?.needsFrame && this.video.readyState >= 2)
      this.onMediaLoaded()
  }

  get temporarilyPaused() {
    return !this.isHost && this.follower.state === 'paused'
  }

  start(hold = false) {
    if (hold) this.follower.hold(useAppStore.getState().media.playback)
    const video = this.video
    for (const name of mediaEvents)
      video.addEventListener(name, this.onMediaLoaded)
    if (this.stream) {
      video.addEventListener('timeupdate', this.onTimeUpdate)
      video.addEventListener('progress', this.onProgress)
    }
    video.addEventListener('volumechange', this.rememberPlayback)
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
        (this.stream &&
          state.media.playback?.state === 'waiting' &&
          state.users !== previous.users &&
          state.users.some(
            user =>
              user.id === state.hostId && user.playbackStatus === 'failed',
          )) ||
        state.connected !== previous.connected
      )
        this.refresh()
    })
    this.heartbeat = setInterval(() => {
      if (this.stream?.checkProgress()) this.failStream(true)
      if (!video.paused && (!video.seeking || (this.stream && this.waiting)))
        this.send('heartbeat')
      if (this.stream && this.joined()) {
        const { media, requestId, playbackReceivedAt } = useAppStore.getState()
        const now = performance.now()
        if (
          media.playback?.state === 'playing' &&
          matchesRoomVideo(this.identity, media) &&
          (now - playbackReceivedAt >= FOLLOW_REPORT_TTL_MS ||
            (!this.isHost && this.follower.uncertain)) &&
          now - this.checkedAt >= FOLLOW_REPORT_TTL_MS
        ) {
          this.checkedAt = now
          this.clock.recheck()
          if (requestId)
            void this.socket
              .timeout(5000)
              .emitWithAck('request_media', requestId)
              .catch(() => {})
        }
        if (!this.isHost && this.publishedFollow) {
          this.follower.checkProgress()
          this.publishFollowState()
        }
      } else if (this.publishedFollow) this.observe(this.publishedFollow)
    }, HEARTBEAT_MS)
    const source = useAppStore.getState().media.source
    if (
      this.stream &&
      source?.kind === 'online' &&
      source.player === 'native' &&
      !source.stream.url
    )
      void this.stream.retry()
    else if (video.error) this.onError()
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
    for (const name of mediaEvents)
      video.removeEventListener(name, this.onMediaLoaded)
    video.removeEventListener('timeupdate', this.onTimeUpdate)
    video.removeEventListener('progress', this.onProgress)
    video.removeEventListener('volumechange', this.rememberPlayback)
    video.removeEventListener('error', this.onError)
    for (const name of Object.keys(this.playbackEvents))
      video.removeEventListener(name, this.handlePlayback)

    document.removeEventListener('visibilitychange', this.onVisibility)
    releaseRate(video)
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
    const command = this.clock.command(
      state.media.playback,
      kind,
      status,
      this.video.currentTime,
      this.video.playbackRate,
    )
    const baseRate = heldBaseRate(this.video)
    if (baseRate !== undefined) command.baseRate = baseRate
    this.socket.emit('playback_command', command)
  }

  private refresh = () => {
    if (this.disposed || this.video.error || this.stream?.suspended) return
    if (!this.joined()) {
      releaseRate(this.video)
      this.clock.stop()
      this.publishFollowState()
      return
    }
    const { media, hostId } = useAppStore.getState()
    const matches = matchesRoomVideo(this.identity, media)
    if (this.stream && !matches) return
    const host = hostId === this.socket.id
    const ready = this.hasMetadata()
    // Start the actual media element even when mobile preload defers metadata.
    // HostPlayback waits for play() to settle before publishing room progress.
    const startSeries =
      host &&
      matches &&
      !this.sessionSocketId &&
      media.source?.kind === 'online' &&
      media.source.series &&
      media.playback?.sequence === 0 &&
      media.playback.state === 'paused'
    if (!ready && ((host && !startSeries) || !matches)) return
    const change = this.updateSession(host)
    if (change === 'initial' && matches && media.playback) {
      // prepare() may call play() before metadata arrives. Never start the
      // new element audibly and then try to mute or pause it afterwards.
      const saved = reconcileTabPlayback(useAppStore.getState())
      if (saved?.muted) this.video.muted = true
      if (saved?.paused && !host) this.follower.hold(media.playback)
      if (!saved && (this.temporarilyPaused || this.video.muted))
        this.rememberPlayback()
    }
    if (startSeries && media.playback) {
      this.stream?.ready(true)
      this.playIntent = true
      this.host.restore({
        timestamp: 0,
        rate: media.playback.rate,
        playing: true,
      })
      this.publishFollowState()
      return
    }
    if (!ready) {
      this.follower.sync(media, matches, null)
      this.loadPausedFrame()
      return this.publishFollowState()
    }
    this.stream?.ready()
    const saved = this.resume
    if (saved && media.playback) {
      this.resume = null
      if (this.isHost && !change) return this.host.restore(saved)
    }
    const target = media.playback ? this.target(media.playback) : 0
    if (this.isHost) this.host.sync(media, matches, target, change)
    else {
      const { playbackReceivedAt, users } = useAppStore.getState()
      this.follower.sync(
        media,
        matches,
        target,
        media.playback
          ? this.clock.timely(media.playback, playbackReceivedAt)
          : undefined,
        !!hostId &&
          !users.some(
            user => user.id === hostId && user.playbackStatus === 'failed',
          ),
      )
    }
    this.publishFollowState()
  }

  private hasMetadata() {
    return (
      this.video.readyState >= 1 &&
      Number.isFinite(this.video.duration) &&
      this.video.duration > 0
    )
  }

  // Some browsers suspend preload before fetching even the metadata. load()
  // restarts the resource, so never interrupt a download or a seek in progress.
  private loadPausedFrame = () => {
    if (
      !this.stream?.needsFrame ||
      this.requestedPausedFrame ||
      this.video.readyState !== 0 ||
      this.video.networkState !== HTMLMediaElement.NETWORK_IDLE ||
      !this.video.paused ||
      !this.joined() ||
      this.follower.state !== 'following'
    )
      return
    const { hostId, media } = useAppStore.getState()
    if (
      hostId === this.socket.id ||
      media.playback?.state !== 'paused' ||
      !matchesRoomVideo(this.identity, media)
    )
      return
    this.requestedPausedFrame = true
    this.video.load()
  }

  private updateSession(host: boolean): SessionChange {
    const sameConnection = this.sessionSocketId === this.socket.id
    if (sameConnection && host === this.isHost) return null
    // Only a live handover sends the role before the new media revision.
    // A rejoin already includes both, even if we missed our promotion.
    const change = !this.sessionSocketId
      ? 'initial'
      : sameConnection && host
        ? 'promotion'
        : 'reconnect'
    this.sessionSocketId = this.socket.id
    this.isHost = host
    this.lastDetail = ''
    this.checkedAt = -Infinity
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
    this.diagnostics.resetCorrections()
    if (hostId === this.socket.id)
      void this.video
        .play()
        .then(this.publishFollowState, this.publishFollowState)
    else {
      this.follower.catchUp(
        media.playback,
        this.hasMetadata() ? this.target(media.playback) : null,
      )
      this.rememberPlayback()
      this.publishFollowState()
    }
  }

  private rememberPlayback = () => {
    const state = useAppStore.getState()
    if (!this.sessionSocketId || !matchesRoomVideo(this.identity, state.media))
      return
    saveTabPlayback(
      state,
      this.video.muted || this.video.volume === 0,
      this.temporarilyPaused,
    )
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
          : this.follower.status(
              this.waiting,
              state.media.playback?.state === 'waiting',
            )
    this.onFollowState(follow)
    const snapshot = state.media.playback
    const detail =
      snapshot &&
      (snapshot.state === 'playing' || snapshot.state === 'waiting') &&
      (follow === 'following' || follow === 'waiting')
        ? this.stream && this.waiting
          ? { kind: 'buffering' as const }
          : this.follower.detail()
        : undefined
    const key = followDetailKey(detail)
    const now = performance.now()
    if (
      !this.isHost &&
      this.joined() &&
      (this.publishedFollow !== follow ||
        this.lastDetail !== key ||
        (detail && now - this.detailAt >= HEARTBEAT_MS))
    ) {
      this.publishedFollow = follow
      this.lastDetail = key
      this.detailAt = now
      this.socket.emit('update_follow_state', {
        revision: state.media.revision,
        status: follow,
        ...(detail && snapshot && { detail, sequence: snapshot.sequence }),
      })
    }
    this.observe(follow)
  }

  private observe(follow: FollowState) {
    if (this.isHost || !this.joined()) return
    const { media } = useAppStore.getState()
    if (
      this.stream &&
      (!this.stream.readyForPlayback || !matchesRoomVideo(this.identity, media))
    )
      return
    this.diagnostics.observe(
      `${this.sessionSocketId}:${this.isHost}:${media.revision}`,
      follow,
      media.playback,
      this.waiting,
      media.playback && follow === 'following' && this.hasMetadata()
        ? this.target(media.playback)
        : undefined,
    )
  }

  private onRate = () => {
    if (this.isHost) {
      // Restoring a hold queues ratechange after ended. A duplicate command
      // would invalidate the sequence that the next episode depends on.
      if (this.video.ended && this.video.playbackRate === this.endedRate) return
      this.endedRate = undefined
      this.send('rate')
    } else {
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
    else {
      this.follower.localWaiting(true)
      this.publishFollowState()
    }
  }

  private onPlaying = () => {
    this.stream?.watchStability()
    this.diagnostics.playing()
    this.follower.localWaiting(false)
    this.clearSeekWait()
    this.waiting = false
    if (this.isHost) this.send('heartbeat')
    else this.publishFollowState()
  }

  private onEnded = () => {
    if (this.isHost) {
      this.endedRate = this.video.playbackRate
      this.send('ended')
    }
  }

  private onPlay = () => {
    this.endedRate = undefined
    clearTimeout(this.pauseTimer)
    this.playIntent = true
    if (this.hasMetadata()) this.stream?.ready(true)
    if (this.isHost) {
      this.host.onPlay()
      this.send('play')
    } else if (!this.follower.consumeRemotePlay()) {
      // Fullscreen, PiP and system play controls also resume at room time.
      return this.resync()
    }
    this.publishFollowState()
  }

  private onPause = () => {
    this.stream?.resetProgress()
    this.clearSeekWait()
    this.waiting = false
    this.playIntent = false
    if (!this.isHost) {
      this.follower.onPause()
      if (this.temporarilyPaused) this.rememberPlayback()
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
      const { media } = useAppStore.getState()
      if (
        media.playback &&
        matchesRoomVideo(this.identity, media) &&
        this.hasMetadata()
      )
        this.follower.onSeeking(this.target(media.playback))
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

  private onError = () => this.failStream(false)

  private failStream(stalled: boolean) {
    releaseRate(this.video)
    this.clearSeekWait()
    this.host.cancel()
    clearTimeout(this.pauseTimer)
    if (!this.stream) return this.diagnostics.error()
    const { media, hostId } = useAppStore.getState()
    if (!matchesRoomVideo(this.identity, media) || !media.playback) return

    this.waiting = false
    // Only the host restores a private clock. Members use the room snapshot
    // or the frame held by their temporary pause, including any later seek.
    if (hostId === this.socket.id && !this.resume) {
      const snapshot = media.playback
      const loaded = this.video.readyState >= 1
      this.resume = {
        timestamp: loaded ? this.video.currentTime : snapshot.timestamp,
        rate: loaded
          ? this.video.playbackRate
          : (snapshot.baseRate ?? snapshot.rate),
        playing:
          this.playIntent ??
          (snapshot.state === 'playing' ||
            !!(
              media.source?.kind === 'online' &&
              media.source.series &&
              snapshot.sequence === 0
            )),
      }
      if (this.joined())
        this.socket.emit('playback_command', {
          revision: media.revision,
          kind: 'waiting',
          state: 'waiting',
          timestamp: this.resume.timestamp,
          rate: this.resume.rate,
        })
    }
    this.follower.resetSource()
    this.diagnostics = new PlaybackDiagnostics(this.video)
    this.stream.failed(stalled)
    // The old request may come back while a replacement is in flight.
    if (stalled) this.video.pause()
  }

  private onVisibility = () => {
    this.stream?.resetProgress()
    this.clock.stop()
    if (document.visibilityState === 'visible' && this.joined()) {
      this.clock.start(this.socket)
      if (this.isHost) {
        if (!this.video.ended) this.send('heartbeat')
      } else if (
        this.follower.state === 'following' &&
        !this.follower.continuous
      )
        this.resync()
    }
  }

  private readonly playbackEvents: Record<string, () => void> = {
    suspend: this.loadPausedFrame,
    emptied: () => {
      // A manual load after metadata discards the seek, but the room may
      // remain paused on the very same sequence.
      if (this.stream && !this.isHost) this.follower.resetSource()
    },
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
    if (['pause', 'ended', 'waiting', 'emptied'].includes(event.type))
      releaseRate(this.video)
    this.playbackEvents[event.type]?.()
  }
}
