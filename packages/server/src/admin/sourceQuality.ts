import type {
  LivePlayback,
  PlatformHealth,
  SourcePhase,
  SourceResult,
} from '@local-party/shared'
import { sourcePhases } from '@local-party/shared'
import type { RoomState } from '../state/RoomState'
import { snapshotMedia } from '../state/media'
import { SourceError } from '../sources/types'

export function classifySourceError(error: unknown): SourceResult {
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout'
  if (error instanceof SourceError) {
    if (error.code === 'unsupported_source') return 'unsupported'
    if (error.code === 'part_missing') return 'part'
  }
  return 'unavailable'
}

// Build a projection explicitly. part.label can include the title of an episode.
export function livePlayback(
  room: RoomState,
  frozen: boolean,
  timings?: Pick<LivePlayback, 'identifyMs' | 'resolveMs'>,
): LivePlayback | undefined {
  const { source, playback } = frozen ? room.media : snapshotMedia(room)
  if (!source) return
  const online = source.kind === 'online'
  const part =
    online && /^p[1-9]\d*$/.test(source.part.id)
      ? Number(source.part.id.slice(1))
      : undefined
  const measured = room.users.find(u => u.id === room.hostId)?.videoDuration
  const duration =
    measured || (online ? source.part.durationSeconds : undefined)
  return {
    source: online
      ? source.player === 'youtube'
        ? 'youtube'
        : 'bilibili'
      : 'file',
    part,
    duration,
    estimated: !measured && !!duration,
    position: playback
      ? Math.min(playback.timestamp, duration ?? Infinity)
      : undefined,
    rate: playback?.rate,
    ...(online ? timings : undefined),
  }
}

function bucket() {
  return {
    requests: sourcePhases.map(phase => ({
      phase,
      total: 0,
      failed: 0,
      rooms: new Set<string>(),
      lastSuccess: 0,
    })),
    members: new Set<string>(),
    recovered: 0,
    recoveryMs: 0,
  }
}

// Ten minute buckets, including the current minute. No room objects or URLs retained.
export class PlatformWindow {
  private minutes = new Map<number, ReturnType<typeof bucket>>()
  private current(now: number) {
    const minute = Math.floor(now / 60000)
    // A delayed sample must not discard more recent observations.
    for (const key of this.minutes.keys())
      if (key <= minute - 10) this.minutes.delete(key)
    if (!this.minutes.has(minute)) this.minutes.set(minute, bucket())
    return this.minutes.get(minute)!
  }
  request(
    session: string,
    phase: SourcePhase,
    result: SourceResult,
    now: number,
  ) {
    const r = this.current(now).requests[sourcePhases.indexOf(phase)]
    r.total++
    if (result === 'ok') r.lastSuccess = Math.max(now, r.lastSuccess)
    else {
      r.failed++
      r.rooms.add(session)
    }
  }
  failed(member: string, now: number) {
    this.current(now).members.add(member)
  }
  recovered(ms: number, now: number) {
    const current = this.current(now)
    current.recovered++
    current.recoveryMs += ms
  }
  read(now: number): PlatformHealth {
    this.current(now)
    const sum = bucket()
    for (const [key, minute] of this.minutes) {
      if (key > Math.floor(now / 60000)) continue
      for (const member of minute.members) sum.members.add(member)
      sum.recovered += minute.recovered
      sum.recoveryMs += minute.recoveryMs
      minute.requests.forEach((r, i) => {
        const total = sum.requests[i]
        total.total += r.total
        total.failed += r.failed
        total.lastSuccess = Math.max(total.lastSuccess, r.lastSuccess)
        for (const room of r.rooms) total.rooms.add(room)
      })
    }
    return {
      since: (Math.floor(now / 60000) - 9) * 60000,
      requests: sum.requests.map(({ rooms, lastSuccess, ...r }) => ({
        ...r,
        affected: rooms.size,
        lastSuccess: lastSuccess || undefined,
      })),
      affectedMembers: sum.members.size,
      recoveries: sum.recovered,
      meanRecoveryMs: sum.recovered
        ? Math.round(sum.recoveryMs / sum.recovered)
        : undefined,
    }
  }
}

export const platform = new PlatformWindow()
