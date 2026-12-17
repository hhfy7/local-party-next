import {
  onlineSessionKey,
  type FollowState,
  type PlaybackCommand,
  type PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { FollowPolicy, HEARTBEAT_MS } from '../playback/syncPolicy'
import { PlayerFeedback } from '../playback/PlaybackDiagnostics'
import { DriftRecovery } from '../playback/recovery'
import { PlaybackClock } from '../playback/PlaybackClock'
import type { Player } from './api'

const ENDED = 0,
  PLAYING = 1,
  PAUSED = 2,
  BUFFERING = 3
const POLL_MS = 250
type Sample = { state: number; time: number; rate: number; at: number }
export type PlayerStatus = FollowState | 'permission' | 'drift'

function jumped(previous: Sample, next: Sample, bufferingSince?: number) {
  if (previous.state === PAUSED && next.state === PAUSED)
    return Math.abs(next.time - previous.time) > 0.05
  // No frames should be assumed to have advanced while the iframe was
  // buffering. A real change to its media clock still signals a user seek.
  const elapsed =
    previous.state === PLAYING
      ? ((bufferingSince ?? next.at) - previous.at) / 1000
      : 0
  return Math.abs(next.time - previous.time - elapsed * previous.rate) > 0.65
}

// A session belongs to one mounted embed and one revision. The store rejects
// obsolete sequence numbers; an iframe may still deliver late local callbacks.
export class YouTubePlayback {
  private drift = new DriftRecovery()
  private timer?: ReturnType<typeof setInterval>
  private unsubscribe?: () => void
  private previous: Sample | undefined
  private socketId: string | undefined
  private host = false
  private ready = false
  private feedback = new PlayerFeedback()
  private readonly clock = new PlaybackClock()
  private readonly policy = new FollowPolicy('youtube')
  private published: PlayerStatus | undefined
  private lastSent = 0
  private bufferingSince: number | undefined
  private waiting = false
  private lastSeek = -Infinity
  private notice: 'permission' | 'unsupportedRate' | undefined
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
    document.addEventListener('visibilitychange', this.onVisibility)
    this.timer = setInterval(this.sample, POLL_MS)
    this.refresh()
  }

  dispose() {
    this.disposed = true
    clearInterval(this.timer)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.clock.stop()
    this.unsubscribe?.()
  }

  private onVisibility = () => {
    this.clock.stop()
    const room = this.room()
    if (document.hidden || !room) return
    this.clock.start(room.socket)
    this.bufferingSince = undefined
    if (this.host) return this.sample(true)
    this.previous = undefined
    if (this.policy.state === 'following')
      this.apply(room.snapshot, room.received)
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
      room.socket.emit('update_follow_state', {
        revision: room.snapshot.revision,
        status:
          mode === 'permission'
            ? 'blocked'
            : mode === 'drift'
              ? 'following'
              : mode,
      })
  }

  private refresh() {
    const room = this.room()
    if (!room) {
      this.clock.stop()
      this.drift.reset()
      this.socketId = undefined
      if (!this.disposed) this.display('offline')
      return
    }
    const { socket, snapshot, host } = room
    if (this.socketId !== socket.id) {
      const first = this.previous === undefined
      this.socketId = socket.id
      this.feedback = new PlayerFeedback()
      this.host = host
      if (this.ready) {
        const duration = this.player.getDuration()
        if (duration > 0)
          socket.emit('online_ready', { revision: snapshot.revision, duration })
      }
      this.published = undefined
      this.clock.start(socket)
      this.policy.resetCursor()
      if (first) {
        if (!host && !this.consent.current) {
          this.policy.block()
          this.notice = 'permission'
        }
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
      this.display(this.notice ?? this.policy.state)
      if (host && !first) this.previous = undefined
    }
    // host_updated precedes the new revision on promotion. The new component
    // will adopt the position, never let a former follower publish its clock.
    if (this.host !== host || host) return
    if (this.notice === 'unsupportedRate' && snapshot.kind === 'rate') {
      this.notice = undefined
      this.policy.catchUp()
    }
    const decision = this.policy.next(snapshot)
    if (decision === 'hold') {
      const time = this.policy.pausedAt
      if (time !== null) this.hold(time, snapshot.rate)
      return
    }
    if (decision) this.apply(snapshot, room.received, decision === 'correct')
  }

  catchUp = () => {
    const room = this.room()
    if (
      !room ||
      room.host ||
      (this.drift.interrupted && performance.now() < this.pendingUntil)
    )
      return
    this.consent.current = true
    this.notice = undefined
    this.policy.catchUp()
    this.pendingUntil = 0
    this.apply(room.snapshot, room.received)
  }

  blocked = () => {
    if (
      this.room()?.snapshot.state !== 'playing' ||
      this.host ||
      this.policy.state !== 'following'
    )
      return
    this.policy.block()
    this.pendingUntil = 0
    this.display('blocked')
  }

  private hold(time: number, rate: number) {
    const p = this.player
    if (p.getPlayerState() !== PAUSED) return
    if (Math.abs(p.getCurrentTime() - time) > 0.15) p.seekTo(time, true)
    if (
      p.getPlaybackRate() !== rate &&
      p.getAvailablePlaybackRates()?.includes(rate)
    )
      p.setPlaybackRate(rate)
  }

  private apply(snapshot: PlaybackSnapshot, received: number, correct = false) {
    const p = this.player
    const now = performance.now()
    const state = p.getPlayerState()
    const playing = snapshot.state === 'playing'
    const target = this.clock.target(
      snapshot,
      received,
      p.getDuration() || Infinity,
    )
    if (
      correct &&
      snapshot.kind === 'heartbeat' &&
      (this.pendingUntil > now || state === BUFFERING)
    )
      return
    if (playing && state !== PLAYING && !this.visible()) return this.blocked()
    const rates = p.getAvailablePlaybackRates()
    if (
      rates?.length &&
      !rates.includes(snapshot.rate) &&
      (state === PLAYING || state === PAUSED)
    ) {
      return this.unsupportedRate()
    }
    const drift = Math.abs((p.getCurrentTime() || 0) - target)
    const seek = correct
      ? drift > 1.5 && now - this.lastSeek > 4000
      : drift > 0.15 || snapshot.kind === 'seek'
    if (
      !playing ||
      !this.ready ||
      state !== PLAYING ||
      !this.visible() ||
      snapshot.kind === 'seek'
    )
      this.drift.reset()
    else if (correct && (seek || drift <= 1.5)) this.drift.observe(seek)
    this.display(
      this.drift.interrupted
        ? 'drift'
        : this.policy.status(snapshot.state === 'waiting'),
    )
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
    const state =
      kind === 'waiting'
        ? 'waiting'
        : current.state === PLAYING
          ? 'playing'
          : current.state === ENDED
            ? 'ended'
            : 'paused'
    room.socket.emit(
      'playback_command',
      this.clock.command(
        room.snapshot,
        kind,
        state,
        current.time,
        current.rate,
      ),
    )
  }

  private observe(snapshot: PlaybackSnapshot, state: number) {
    if (this.host || !this.ready) return
    const mode = this.policy.state
    const expected = snapshot.state === 'playing' && mode !== 'paused'
    const playing = expected && mode === 'following' && state === PLAYING
    const issue = !expected
      ? null
      : mode === 'blocked'
        ? 'blocked'
        : this.waiting
          ? 'buffering'
          : null
    this.feedback.observe(expected, playing, issue, snapshot.revision)
  }

  // Events cover play/pause/rate changes. The IFrame API exposes no seek
  // event, so also sample its clock while paused and while playing.
  sample = (restoring = false) => {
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
      this.drift.reset()
      this.bufferingSince ??= at
      if (at - this.bufferingSince >= HEARTBEAT_MS && !this.waiting && prev) {
        this.waiting = true
        if (this.host) this.send('waiting', { ...prev, at })
        if (this.policy.state === 'following') this.display('waiting')
      }
      if (this.waiting) this.observe(snapshot, state)
      return
    }
    if (![PLAYING, PAUSED, ENDED].includes(state)) {
      if (this.pendingUntil && at >= this.pendingUntil) this.blocked()
      this.observe(snapshot, state)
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
    const buffered = this.bufferingSince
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
      if (wasWaiting || restoring) {
        this.display('following')
        this.send('restore', current)
      } else if (prev?.state !== state)
        this.send(
          state === PLAYING ? 'play' : state === ENDED ? 'ended' : 'pause',
          current,
        )
      else if (prev.rate !== rate) this.send('rate', current)
      else if (jumped(prev, current, buffered)) this.send('seek', current)
      else if (state === PLAYING && at - this.lastSent >= HEARTBEAT_MS)
        this.send('heartbeat', current)
      return
    }
    this.observe(snapshot, state)
    if (this.policy.state === 'blocked') {
      if (state === PLAYING && prev?.state !== PLAYING) this.catchUp()
      return
    }
    const pausedAt = this.policy.pausedAt
    if (pausedAt !== null) {
      if (state === PLAYING) this.catchUp()
      else this.hold(pausedAt, snapshot.rate)
      return
    }
    const target = this.clock.target(
      snapshot,
      room.received,
      duration || Infinity,
    )
    const mismatch = (state === PLAYING) !== (snapshot.state === 'playing')
    if (wasWaiting)
      this.display(this.policy.status(snapshot.state === 'waiting'))
    // A stalled decoder has not made a local seek. On resume use the newest
    // authoritative position, even if all heartbeats arrived while buffering.
    if (
      buffered !== undefined &&
      prev &&
      !mismatch &&
      rate === snapshot.rate &&
      state === PLAYING &&
      !jumped(prev, current, buffered) &&
      Math.abs(time - target) > 1.5
    ) {
      this.apply(snapshot, room.received)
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
          this.unsupportedRate()
        } else if (mismatch || state === PAUSED)
          this.apply(snapshot, room.received)
      }
      return
    }
    if (state === PAUSED && snapshot.state === 'playing') {
      this.drift.reset()
      this.policy.pause(time)
      this.display('paused')
      return
    }
    if (
      mismatch ||
      rate !== snapshot.rate ||
      (prev &&
        jumped(prev, current, buffered) &&
        Math.abs(time - target) > (state === PAUSED ? 0.15 : 0.65))
    )
      this.apply(snapshot, room.received)
  }

  private unsupportedRate() {
    this.notice = 'unsupportedRate'
    this.pendingUntil = 0
    this.policy.block()
    this.player.pauseVideo()
    this.display(this.notice)
  }
}
