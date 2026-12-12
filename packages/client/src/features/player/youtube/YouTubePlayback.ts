import {
  onlineSessionKey,
  type FollowState,
  type PlaybackCommand,
  type PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { targetTime } from '../playback/syncPolicy'
import type { Player } from './api'

const ENDED = 0,
  PLAYING = 1,
  PAUSED = 2,
  BUFFERING = 3
const POLL_MS = 250
const HEARTBEAT_MS = 2000
type Sample = { state: number; time: number; rate: number; at: number }
export type PlayerStatus = FollowState | 'permission' | 'unsupportedRate'

function jumped(previous: Sample, next: Sample) {
  if (previous.state === PAUSED && next.state === PAUSED)
    return Math.abs(next.time - previous.time) > 0.05
  const elapsed =
    previous.state === PLAYING ? (next.at - previous.at) / 1000 : 0
  return Math.abs(next.time - previous.time - elapsed * previous.rate) > 0.65
}

// A session belongs to one mounted embed and one revision. The store rejects
// obsolete sequence numbers; an iframe may still deliver late local callbacks.
export class YouTubePlayback {
  private timer?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private previous?: Sample
  private socketId?: string
  private host = false
  private ready = false
  private latency = 0
  private published?: PlayerStatus
  private lastSent = 0
  private bufferingSince?: number
  private waiting = false
  private lastSeek = -Infinity
  private mode: PlayerStatus = 'following'
  private pendingUntil = 0
  private disposed = false

  constructor(
    private player: Player,
    private key: string,
    private videoId: string,
    private consent: { current: boolean },
    private status: (state: PlayerStatus) => void,
    private error: (message: string) => void,
    private visible: () => boolean,
  ) {}

  start() {
    this.unsubscribe = useAppStore.subscribe((s, prev) => {
      if (
        s.media.playback !== prev.media.playback ||
        s.connected !== prev.connected ||
        s.currentUser?.id !== prev.currentUser?.id ||
        s.hostId !== prev.hostId
      )
        this.refresh()
    })
    this.timer = setInterval(this.sample, POLL_MS)
    this.refresh()
  }

  dispose() {
    this.disposed = true
    clearInterval(this.timer)
    this.unsubscribe?.()
  }

  private room() {
    const s = useAppStore.getState()
    if (
      this.disposed ||
      onlineSessionKey(s.media) !== this.key ||
      !s.connected ||
      !s.socket?.connected ||
      s.currentUser?.id !== s.socket.id ||
      !s.media.playback
    )
      return
    return {
      socket: s.socket,
      snapshot: s.media.playback,
      host: s.hostId === s.socket.id,
      received: s.playbackReceivedAt,
    }
  }

  private display(mode: PlayerStatus) {
    if (this.published === mode) return
    this.published = mode
    this.status(mode)
    const room = this.room()
    if (room && !room.host)
      room.socket.emit(
        'update_follow_state',
        mode === 'permission'
          ? 'blocked'
          : mode === 'unsupportedRate'
            ? 'local'
            : mode,
      )
  }

  private refresh() {
    const room = this.room()
    if (!room) {
      this.socketId = undefined
      if (!this.disposed) this.display('offline')
      return
    }
    const { socket, snapshot, host } = room
    if (this.socketId !== socket.id) {
      const first = this.previous === undefined
      this.socketId = socket.id
      this.host = host
      if (this.ready) {
        const duration = this.player.getDuration()
        if (duration > 0)
          socket.emit('online_ready', { revision: snapshot.revision, duration })
      }
      this.published = undefined
      const start = performance.now()
      void socket
        .timeout(2000)
        .emitWithAck('measure_latency')
        .then(
          () => {
            if (this.socketId === socket.id)
              this.latency = Math.min((performance.now() - start) / 2, 1000)
          },
          () => {},
        )
      if (first) {
        if (!host && !this.consent.current) this.mode = 'permission'
        if (host) {
          if (snapshot.timestamp > 0)
            this.player.cueVideoById(this.videoId, snapshot.timestamp)
          if (snapshot.rate !== 1) this.player.setPlaybackRate(snapshot.rate)
          if (snapshot.state !== 'paused')
            socket.emit('playback_command', {
              revision: snapshot.revision,
              kind: 'restore',
              state: 'paused',
              timestamp: snapshot.timestamp,
              rate: snapshot.rate,
            })
        }
      }
      this.display(this.mode)
      if (host && !first) this.previous = undefined
    }
    // host_updated precedes the new revision on promotion. The new component
    // will adopt the position, never let a former follower publish its clock.
    if (this.host !== host || host || this.mode !== 'following') return
    this.apply(snapshot, room.received)
  }

  catchUp = () => {
    const room = this.room()
    if (!room || room.host) return
    this.consent.current = true
    this.mode = 'following'
    this.pendingUntil = 0
    this.apply(room.snapshot, room.received, true)
  }

  blocked = () => {
    if (
      this.room()?.snapshot.state !== 'playing' ||
      this.host ||
      this.mode !== 'following'
    )
      return
    this.mode = 'blocked'
    this.pendingUntil = 0
    this.display(this.mode)
  }

  private apply(snapshot: PlaybackSnapshot, received: number, force = false) {
    const p = this.player
    const now = performance.now()
    const state = p.getPlayerState()
    const playing = snapshot.state === 'playing'
    const target = targetTime(
      snapshot,
      received,
      now,
      this.latency,
      p.getDuration() || Infinity,
    )
    const heartbeat = !force && playing && snapshot.kind === 'heartbeat'
    if (heartbeat && (this.pendingUntil > now || state === BUFFERING)) return
    if (playing && state !== PLAYING && !this.visible()) return this.blocked()
    const rates = p.getAvailablePlaybackRates()
    if (
      rates?.length &&
      !rates.includes(snapshot.rate) &&
      (state === PLAYING || state === PAUSED)
    ) {
      this.mode = 'unsupportedRate'
      this.display(this.mode)
      return
    }
    this.display(snapshot.state === 'waiting' ? 'waiting' : 'following')
    // seekTo on an unstarted/cued YouTube player implicitly plays it.
    // Preserve the room's paused state, even before the first user gesture.
    if (
      !playing &&
      state !== PAUSED &&
      state !== PLAYING &&
      state !== BUFFERING
    ) {
      if (this.pendingUntil) p.pauseVideo()
      if (
        target > 0 ||
        snapshot.kind === 'seek' ||
        this.pendingUntil ||
        p.getCurrentTime() > 0
      )
        p.cueVideoById(this.videoId, target)
      this.pendingUntil = 0
      return
    }
    const drift = Math.abs((p.getCurrentTime() || 0) - target)
    const seek = heartbeat
      ? drift > 1.5 && now - this.lastSeek > 4000
      : drift > 0.15 || snapshot.kind === 'seek'
    const rateChange = p.getPlaybackRate() !== snapshot.rate
    if (
      !seek &&
      !rateChange &&
      state === (playing ? PLAYING : PAUSED) &&
      !this.pendingUntil
    )
      return
    this.pendingUntil = now + 3000
    if (seek) {
      this.lastSeek = now
      p.seekTo(target, true)
    }
    if (rateChange) p.setPlaybackRate(snapshot.rate)
    if (playing && state !== PLAYING) p.playVideo()
    else if (!playing) p.pauseVideo()
    // A paused seek may complete without a state-change notification.
    queueMicrotask(this.sample)
  }

  private send(kind: PlaybackCommand['kind'], current: Sample) {
    const room = this.room()
    if (!room?.host || !this.host || room.socket.id !== this.socketId) return
    this.lastSent = current.at
    room.socket.emit('playback_command', {
      revision: room.snapshot.revision,
      kind,
      timestamp: current.time,
      rate: current.rate,
      state:
        kind === 'waiting'
          ? 'waiting'
          : current.state === PLAYING
            ? 'playing'
            : current.state === ENDED
              ? 'ended'
              : 'paused',
    })
  }

  // Events cover play/pause/rate changes. The IFrame API exposes no seek
  // event, so also sample its clock while paused and while playing.
  sample = () => {
    const room = this.room()
    if (!room || room.host !== this.host || room.socket.id !== this.socketId)
      return
    const p = this.player
    const current = {
      state: p.getPlayerState(),
      time: p.getCurrentTime(),
      rate: p.getPlaybackRate(),
      at: performance.now(),
    }
    const { state, time, rate, at } = current
    const prev = this.previous
    const { snapshot } = room
    if (state === BUFFERING) {
      this.bufferingSince ??= at
      if (at - this.bufferingSince >= HEARTBEAT_MS && !this.waiting && prev) {
        this.waiting = true
        if (this.host) this.send('waiting', { ...prev, at })
        if (this.mode === 'following') this.display('waiting')
      }
      return
    }
    if (![PLAYING, PAUSED, ENDED].includes(state)) {
      if (this.pendingUntil && at >= this.pendingUntil) this.blocked()
      return
    }
    if (!Number.isFinite(time) || !(rate > 0)) return
    const url = p.getVideoUrl()
    if (
      url &&
      new URL(url, 'https://www.youtube.com').searchParams.get('v') !==
        this.videoId
    )
      return this.error('当前播放的内容已改变，请重新载入房间影片')
    const buffered = this.bufferingSince !== undefined
    this.bufferingSince = undefined
    const wasWaiting = this.waiting
    this.waiting = false
    this.previous = current
    const duration = p.getDuration()
    if (
      !this.ready &&
      state === PLAYING &&
      Number.isFinite(duration) &&
      duration > 0
    ) {
      this.ready = true
      room.socket.emit('online_ready', {
        revision: snapshot.revision,
        duration,
      })
    }
    if (this.host) {
      if (wasWaiting) {
        this.display('following')
        this.send('restore', current)
      } else if (prev?.state !== state)
        this.send(
          state === PLAYING ? 'play' : state === ENDED ? 'ended' : 'pause',
          current,
        )
      else if (prev.rate !== rate) this.send('rate', current)
      else if (jumped(prev, current)) this.send('seek', current)
      else if (state === PLAYING && at - this.lastSent >= HEARTBEAT_MS)
        this.send('heartbeat', current)
      return
    }
    if (this.mode === 'blocked' || this.mode === 'permission') {
      if (state === PLAYING && prev?.state !== PLAYING) {
        if (snapshot.state === 'playing') this.catchUp()
        else this.detach()
      }
      return
    }
    if (this.mode !== 'following') return
    const target = targetTime(
      snapshot,
      room.received,
      at,
      this.latency,
      duration || Infinity,
    )
    const mismatch = (state === PLAYING) !== (snapshot.state === 'playing')
    if (wasWaiting)
      this.display(snapshot.state === 'waiting' ? 'waiting' : 'following')
    // A stalled decoder has not made a local seek. On resume use the newest
    // authoritative position, even if all heartbeats arrived while buffering.
    if (
      buffered &&
      prev &&
      !mismatch &&
      state === PLAYING &&
      Math.abs(time - prev.time) < 0.65 &&
      Math.abs(time - target) > 1.5
    ) {
      this.apply(snapshot, room.received, true)
      return
    }
    if (state === ENDED && duration > 0 && target >= duration - 1.5) return
    if (this.pendingUntil) {
      if (
        !mismatch &&
        rate === snapshot.rate &&
        Math.abs(time - target) < (state === PAUSED ? 0.25 : 1.5)
      )
        this.pendingUntil = 0
      else if (at >= this.pendingUntil) {
        this.pendingUntil = 0
        if (mismatch && snapshot.state === 'playing') this.blocked()
        else if (rate !== snapshot.rate) {
          this.mode = 'unsupportedRate'
          this.display(this.mode)
        } else if (mismatch || state === PAUSED) this.detach()
      }
      return
    }
    if (
      mismatch ||
      rate !== snapshot.rate ||
      (prev &&
        jumped(prev, current) &&
        Math.abs(time - target) > (state === PAUSED ? 0.15 : 0.65))
    )
      this.detach()
  }

  private detach() {
    this.mode = 'local'
    this.display(this.mode)
  }
}
