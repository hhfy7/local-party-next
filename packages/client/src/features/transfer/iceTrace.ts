import {
  iceKinds,
  iceProbeCounters,
  iceProtocols,
  MAX_ICE_PROBES,
  type IceAttempt,
  type IceEndpoint,
  type IcePath,
  type IceProbe,
  type IceTrace,
} from '@local-party/shared'
import { summarizeChecks } from './transferDiagnostics'

function family(address: unknown) {
  if (typeof address !== 'string') return
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return 'IPv4'
  if (address.includes(':') && /^[\da-f:.]+$/i.test(address)) return 'IPv6'
  return undefined
}

function protocol(value: unknown) {
  return iceProtocols.find(p => p.toLowerCase() === value)
}

function endpoint(candidate?: {
  address?: string
  ip?: string
  port?: number
  candidateType?: string
}): IceEndpoint {
  const address = candidate?.address || candidate?.ip
  const port = candidate?.port
  const ip = family(address)
  const kind = iceKinds.find(k => k === candidate?.candidateType)
  return {
    ...(ip && { family: ip }),
    ...(kind && { kind }),
    ...(address && { address }),
    ...(port !== undefined && { port }),
  }
}

function path(stats: RTCStatsReport, pair: RTCIceCandidatePairStats): IcePath {
  const local = stats.get(pair.localCandidateId)
  const remote = stats.get(pair.remoteCandidateId)
  const transport = protocol(local?.protocol ?? remote?.protocol)
  return {
    local: endpoint(local),
    remote: endpoint(remote),
    ...(transport && { protocol: transport }),
  }
}

// A succeeded or nominated pair alone is not evidence of selection.
function selectedPair(stats: RTCStatsReport) {
  for (const stat of stats.values()) {
    if (stat.type !== 'transport' || !stat.selectedCandidatePairId) continue
    const pair = stats.get(stat.selectedCandidatePairId)
    if (pair?.type !== 'candidate-pair') continue
    return path(stats, pair)
  }
  return undefined
}

// Counters describe groups of paths. Do not add successive samples together:
// browsers remove failed pairs before the overall connection deadline.
function observePeaks(attempt: IceAttempt, checks: IceAttempt['peaks']) {
  if (!checks) return
  const previous = attempt.peaks
  if (!previous) {
    attempt.peaks = { ...checks }
    return
  }
  for (const key of ['tested', 'responded', 'succeeded', 'incoming'] as const) {
    if (checks[key] !== undefined)
      previous[key] = Math.max(previous[key] ?? 0, checks[key])
  }
}

export class IceTraceRecorder {
  private readonly start = performance.now()
  private readonly mappings = new Map<number, Set<string>>()
  private readonly probes = new Map<number, Map<string, IceProbe>>()
  readonly data: IceTrace = { attempts: [] }

  private elapsed() {
    return Math.max(0, Math.round(performance.now() - this.start))
  }

  private attempt(round: number) {
    let item = this.data.attempts.find(attempt => attempt.round === round)
    if (!item) {
      item = { round, families: [], protocols: [] }
      this.data.attempts.push(item)
    }
    return item
  }

  // Compare only locally observed external endpoints. The sets never leave
  // this object and are discarded as soon as initial negotiation ends.
  candidates(round: number, sdp: string) {
    if (this.data.ready) return
    const attempt = this.attempt(round)
    for (const match of sdp.matchAll(
      /^a=candidate:\S+ \d+ (udp|tcp) \d+ (\S+) (\d+) typ (\w+)/gim,
    )) {
      const ip = family(match[2])
      const transport = protocol(match[1]!.toLowerCase())
      if (ip && !attempt.families.includes(ip)) attempt.families.push(ip)
      if (transport && !attempt.protocols.includes(transport))
        attempt.protocols.push(transport)
      if (ip && match[4] === 'srflx') {
        const seen = this.mappings.get(round) ?? new Set<string>()
        seen.add(`${transport} ${match[2]} ${match[3]}`)
        this.mappings.set(round, seen)
      }
    }
    // The previous attempt can still acquire a mapping during overlap.
    for (const item of this.data.attempts) {
      const a = this.mappings.get(item.round - 1)
      const b = this.mappings.get(item.round)
      if (a && b)
        item.mappingChanged =
          a.size !== b.size || [...a].some(key => !b.has(key))
    }
  }

  // Only count pairs with observed traffic. The counters are cumulative
  // and reports can lose candidates or arrive out of order.
  private observeProbes(attempt: IceAttempt, stats: RTCStatsReport) {
    let seen = this.probes.get(attempt.round)
    if (!seen) {
      seen = new Map()
      this.probes.set(attempt.round, seen)
    }
    for (const [id, stat] of stats) {
      if (
        stat.type !== 'candidate-pair' ||
        !iceProbeCounters.some(key => stat[key] > 0)
      )
        continue
      let probe = seen.get(id)
      if (!probe) {
        if (seen.size >= MAX_ICE_PROBES) {
          attempt.moreProbes = true
          continue
        }
        probe = path(stats, stat)
        seen.set(id, probe)
        attempt.probes ??= []
        attempt.probes.push(probe)
      } else {
        const current = path(stats, stat)
        Object.assign(probe.local, current.local)
        Object.assign(probe.remote, current.remote)
        if (current.protocol) probe.protocol = current.protocol
      }
      for (const key of iceProbeCounters) {
        const value = stat[key]
        if (Number.isSafeInteger(value) && value >= 0)
          probe[key] = Math.max(value, probe[key] ?? 0)
      }
    }
  }

  sample(round: number, stats: RTCStatsReport) {
    const checks = summarizeChecks(stats)
    const attempt = this.attempt(round)
    observePeaks(attempt, checks)
    this.observeProbes(attempt, stats)
    if (this.data.ready?.round === round)
      Object.assign(this.data.ready, selectedPair(stats))
    return checks
  }

  ready(round: number) {
    this.attempt(round)
    this.data.ready = { round, ms: this.elapsed(), local: {}, remote: {} }
    this.clearMappings()
  }

  firstChunk() {
    this.data.firstChunkMs ??= this.elapsed()
  }

  clearMappings() {
    this.mappings.clear()
  }
}
