import type {
  LivePlayback,
  PlatformHealth,
  SourcePhase,
  SourceResult,
} from '@local-party/shared'
import { sourcePhases } from '@local-party/shared/admin'
import type { RoomState } from '../state/RoomState'
import { snapshotMedia } from '../state/media'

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
    source: online ? source.provider.id : 'file',
    ...(part !== undefined && { part }),
    ...(duration !== undefined && { duration }),
    estimated: !measured && !!duration,
    ...(playback && {
      position: Math.min(playback.timestamp, duration ?? Infinity),
      rate: playback.rate,
    }),
    ...(online ? timings : undefined),
  }
}

function counter() {
  return { total: 0, failed: 0, rooms: new Set<string>(), lastSuccess: 0 }
}

function bucket() {
  return {
    requests: { identify: counter(), resolve: counter(), refresh: counter() },
    members: new Map<string, number>(),
    automatic: 0,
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
    const r = this.current(now).requests[phase]
    r.total++
    if (result === 'ok') r.lastSuccess = Math.max(now, r.lastSuccess)
    else {
      r.failed++
      r.rooms.add(session)
    }
  }
  failed(member: string, now: number) {
    const counts = this.current(now).members
    counts.set(member, (counts.get(member) ?? 0) + 1)
  }
  recovered(ms: number, now: number, automatic = false) {
    const current = this.current(now)
    if (automatic) current.automatic++
    current.recovered++
    current.recoveryMs += ms
  }
  read(now: number): PlatformHealth {
    this.current(now)
    const sum = bucket()
    for (const [key, minute] of this.minutes) {
      if (key > Math.floor(now / 60000)) continue
      for (const [member, count] of minute.members)
        sum.members.set(member, (sum.members.get(member) ?? 0) + count)
      sum.automatic += minute.automatic
      sum.recovered += minute.recovered
      sum.recoveryMs += minute.recoveryMs
      for (const phase of sourcePhases) {
        const r = minute.requests[phase]
        const total = sum.requests[phase]
        total.total += r.total
        total.failed += r.failed
        total.lastSuccess = Math.max(total.lastSuccess, r.lastSuccess)
        for (const room of r.rooms) total.rooms.add(room)
      }
    }
    return {
      since: (Math.floor(now / 60000) - 9) * 60000,
      requests: sourcePhases.map(phase => {
        const { rooms, lastSuccess, ...counts } = sum.requests[phase]
        return {
          phase,
          ...counts,
          affected: rooms.size,
          ...(lastSuccess > 0 && { lastSuccess }),
        }
      }),
      affectedMembers: sum.members.size,
      recoveries: sum.recovered,
      automaticRecoveries: sum.automatic,
      repeatedMembers: [...sum.members.values()].filter(count => count >= 3)
        .length,
      ...(sum.recovered && {
        meanRecoveryMs: Math.round(sum.recoveryMs / sum.recovered),
      }),
    }
  }
}

export const platform = new PlatformWindow()
