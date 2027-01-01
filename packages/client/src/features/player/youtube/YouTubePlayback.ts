import {
  onlineSessionKey,
  type FollowState,
  type PlaybackCommand,
  type PlaybackSnapshot,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { FollowPolicy, HEARTBEAT_MS } from '../playback/syncPolicy'
import { PlayerFeedback } from '../playback/PlaybackDiagnostics'
import { PlaybackClock } from '../playback/PlaybackClock'
import type { Player } from './api'

const ENDED = 0,
  PLAYING = 1,
  PAUSED = 2,
  BUFFERING = 3
const POLL_MS = 250
const SEEK_THRESHOLD = 0.65
type Sample = { state: number; time: number; rate: number; at: number }
type BufferStart = Sample & { restoring: boolean }
export type PlayerStatus = FollowState | 'permission'

function knownDuration(duration: number) {
  return Number.isFinite(duration) && duration > 0
}

function jumped(previous: Sample, next: Sample, bufferingSince?: number) {
  if (previous.state === PAUSED && next.state === PAUSED)
    return Math.abs(next.time - previous.time) > 0.05
  // No frames should be assumed to have advanced while the iframe was
  // buffering. A real change to its media clock still signals a user seek.
  const elapsed =
    previous.state === PLAYING
      ? ((bufferingSince ?? next.at) - previous.at) / 1000
      : 0
  return (
    Math.abs(next.time - previous.time - elapsed * previous.rate) >
    SEEK_THRESHOLD
  )
}

function hostCommand(
  previous: Sample | undefined,
  current: Sample,
  context: {
    buffer: BufferStart | undefined
    wasWaiting: boolean
    restoring: boolean
    lastSent: number
  },
): PlaybackCommand['kind'] | undefined {
  const { buffer, wasWaiting, restoring, lastSent } = context
  if (restoring || buffer?.restoring) return 'restore'
  if (wasWaiting) {
    // A long stall can reset the iframe clock briefly. Only a jump visible
    // both on entry and on recovery should move a paused viewer's frame.
    if (
      previous &&
      buffer &&
      previous.state !== ENDED &&
      current.state !== ENDED &&
      jumped(previous, buffer) &&
      jumped(previous, current, buffer.at) &&
      Math.abs(current.time - buffer.time) <= SEEK_THRESHOLD
    )
      return 'seek'
    return 'restore'
  }
  if (previous?.state !== current.state) {
    if (current.state === PLAYING) return 'play'
    return current.state === ENDED ? 'ended' : 'pause'
  }
  // A paused clock cannot advance from a rate change. A seek carries both
  // values and also updates the frame held by temporarily paused members.
  if (previous.rate !== current.rate)
    return current.state === PAUSED && jumped(previous, current)
      ? 'seek'
      : 'rate'
  if (jumped(previous, current, buffer?.at)) return 'seek'
  if (current.state === PLAYING && current.at - lastSent >= HEARTBEAT_MS)
    return 'heartbeat'
  return undefined
}

// A session belongs to one mounted embed and one revision. The store rejects
// obsolete sequence numbers; an iframe may still deliver late local callbacks.
export class YouTubePlayback {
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
  private bufferStart: BufferStart | undefined
  private waiting = false
  private lastSeek = -Infinity
  private notice:
    | { kind: 'permission' }
    | { kind: 'unsupportedRate'; rate: number }
    | undefined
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
    this.bufferStart = undefined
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
        status: mode === 'permission' ? 'blocked' : mode,
      })
  }

  private refresh() {
    const room = this.room()
    if (!room) {
      this.clock.stop()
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
        // The new seat starts in loading. An incomplete iframe must report
        // again on the first playable sample with a real duration.
        this.ready = knownDuration(duration)
        if (this.ready)
          socket.emit('online_ready', { revision: snapshot.revision, duration })
      }
      this.published = undefined
      this.clock.start(socket)
      this.policy.resetCursor()
      if (!host && first && !this.consent.current) {
        if (snapshot.state !== 'playing' && snapshot.timestamp > 0)
          this.player.cueVideoById(this.videoId, snapshot.timestamp)
        this.policy.block()
        this.notice = { kind: 'permission' }
      }
      if (host) {
        this.previous = undefined
        this.bufferStart = undefined
        this.waiting = false
        if (!first || snapshot.timestamp > 0 || snapshot.state === 'waiting')
          this.player.cueVideoById(this.videoId, snapshot.timestamp)
        if (this.player.getPlaybackRate() !== snapshot.rate)
          this.player.setPlaybackRate(snapshot.rate)
        if (snapshot.state !== 'paused')
          socket.emit('playback_command', {
            revision: snapshot.revision,
            kind: 'restore',
            state: 'paused',
            timestamp: snapshot.timestamp,
            rate: snapshot.rate,
          })
      }
      this.display(this.notice?.kind ?? this.policy.state)
    }
    // host_updated precedes the new revision on promotion. The new component
    // will adopt the position, never let a former follower publish its clock.
    if (this.host !== host || host) return
    // The rate event may have been missed while disconnected. Retry only
    // when the requested speed changes, even if the iframe advertised it.
    if (
      this.notice?.kind === 'unsupportedRate' &&
      snapshot.rate !== this.notice.rate
    ) {
      this.notice = undefined
      this.policy.catchUp()
      this.policy.resetCursor()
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
    if (!room || room.host) return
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
    const tolerance = this.policy.consumePausedSeek() ? 0 : 0.15
    if (Math.abs(p.getCurrentTime() - time) > tolerance) p.seekTo(time, true)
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
      return this.unsupportedRate(snapshot.rate)
    }
    this.display(this.policy.status(snapshot.state === 'waiting'))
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
    const seek = correct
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

  private observe(
    snapshot: PlaybackSnapshot,
    state: number,
    clock?: { time: number; target: number },
  ) {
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
    this.feedback.observe(
      expected,
      playing,
      issue,
      snapshot.revision,
      clock && { ...clock, sequence: snapshot.sequence },
    )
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
      this.bufferStart ??= { ...current, restoring }
      if (at - this.bufferStart.at >= HEARTBEAT_MS && !this.waiting && prev) {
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
    if (
      !Number.isFinite(time) ||
      time < 0 ||
      !Number.isFinite(rate) ||
      rate <= 0
    )
      return
    const url = p.getVideoUrl()
    if (
      url &&
      new URL(url, 'https://www.youtube.com').searchParams.get('v') !==
        this.videoId
    )
      return this.error('当前播放的内容已改变，请重新载入房间影片')
    const buffered = this.bufferStart
    this.bufferStart = undefined
    const wasWaiting = this.waiting
    this.waiting = false
    this.previous = current
    const duration = p.getDuration()
    if (!this.ready && state === PLAYING && knownDuration(duration)) {
      this.ready = true
      room.socket.emit('online_ready', {
        revision: snapshot.revision,
        duration,
      })
    }
    if (this.host) {
      const kind = hostCommand(prev, current, {
        buffer: buffered,
        wasWaiting,
        restoring,
        lastSent: this.lastSent,
      })
      if (wasWaiting || restoring) this.display('following')
      if (kind) this.send(kind, current)
      return
    }
    const target = this.clock.target(
      snapshot,
      room.received,
      duration || Infinity,
    )
    this.observe(snapshot, state, { time, target })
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
      !jumped(prev, current, buffered.at) &&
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
          this.unsupportedRate(snapshot.rate)
        } else if (mismatch || state === PAUSED)
          this.apply(snapshot, room.received)
      }
      return
    }
    if (state === PAUSED && snapshot.state === 'playing') {
      this.policy.pause(time)
      this.display('paused')
      return
    }
    if (
      mismatch ||
      rate !== snapshot.rate ||
      (prev &&
        jumped(prev, current, buffered?.at) &&
        Math.abs(time - target) > (state === PAUSED ? 0.15 : 0.65))
    )
      this.apply(snapshot, room.received)
  }

  private unsupportedRate(rate: number) {
    this.notice = { kind: 'unsupportedRate', rate }
    this.pendingUntil = 0
    this.policy.block()
    this.player.pauseVideo()
    this.display(this.notice.kind)
  }
}
