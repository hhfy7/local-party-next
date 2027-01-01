import type { Socket } from 'socket.io-client'
import type {
  ClientToServerEvents,
  PlaybackCommand,
  PlaybackSnapshot,
  ServerToClientEvents,
} from '@local-party/shared'
import { PLAYBACK_SAMPLE_WINDOW_MS } from '@local-party/shared'
import { targetTime } from './syncPolicy'

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>
const SAMPLE_TTL_MS = 20000

// Bind the server's wall clock to a local monotonic clock. The midpoint is
// an estimate: an asymmetric path can bias it by up to half the round trip.
// Prefer the least-queued recent probe, without retaining a stale offset.
export class PlaybackClock {
  private sample: { offset: number; rtt: number; at: number } | undefined
  private timer?: ReturnType<typeof setInterval>
  private measure: (() => Promise<void>) | undefined
  private generation = 0

  private recentSample(now: number) {
    return this.sample && now - this.sample.at < SAMPLE_TTL_MS
      ? this.sample
      : undefined
  }

  start(socket: RoomSocket) {
    this.stop()
    const { generation } = this
    const connection = socket.id
    let pending = false
    const measure = async () => {
      if (pending || !socket.connected || socket.id !== connection) return
      pending = true
      const start = performance.now()
      try {
        const server = await socket.timeout(2000).emitWithAck('measure_latency')
        const at = performance.now()
        if (
          generation !== this.generation ||
          socket.id !== connection ||
          !socket.connected ||
          !Number.isFinite(server)
        )
          return
        const rtt = at - start
        const recent = this.recentSample(at)
        if (!recent || recent.rtt >= rtt)
          this.sample = { offset: server - (start + at) / 2, rtt, at }
      } catch {
        // Without a current estimate, project from arrival only.
        if (generation === this.generation) this.sample = undefined
      } finally {
        pending = false
      }
    }
    this.measure = measure
    void measure()
    this.timer = setInterval(measure, 10000)
  }

  // While a same-connection probe is in flight the current offset can still
  // distinguish an old heartbeat from genuine drift after buffering.
  recheck() {
    void this.measure?.()
  }

  stop() {
    clearInterval(this.timer)
    this.measure = undefined
    this.generation++
    this.sample = undefined
  }

  command(
    snapshot: PlaybackSnapshot,
    kind: PlaybackCommand['kind'],
    state: PlaybackCommand['state'],
    timestamp: number,
    rate: number,
  ): PlaybackCommand {
    const now = performance.now()
    const sample = this.recentSample(now)
    return {
      revision: snapshot.revision,
      kind,
      state,
      timestamp,
      rate,
      ...(kind === 'heartbeat' ? { afterSequence: snapshot.sequence } : {}),
      ...(state === 'playing' && sample
        ? { capturedAt: now + sample.offset }
        : {}),
    }
  }

  timely(snapshot: PlaybackSnapshot, receivedAt: number) {
    const sample = this.recentSample(performance.now())
    if (!sample) return undefined
    const age = receivedAt + sample.offset - snapshot.sampledAt
    return age >= -100 && age <= PLAYBACK_SAMPLE_WINDOW_MS
  }

  target(snapshot: PlaybackSnapshot, receivedAt: number, duration: number) {
    const now = performance.now()
    const sample = this.recentSample(now)
    const delay = sample ? receivedAt + sample.offset - snapshot.sampledAt : 0
    return targetTime(
      snapshot,
      receivedAt,
      now,
      delay > 0 && delay <= PLAYBACK_SAMPLE_WINDOW_MS ? delay : 0,
      duration,
    )
  }
}
