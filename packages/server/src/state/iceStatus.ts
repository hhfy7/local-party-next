import { isIP } from 'node:net'
import {
  iceFamilies,
  iceProbeCounters,
  iceProtocols,
  iceKinds,
  MAX_ICE_PROBES,
  MAX_ICE_RESTARTS,
  iceStates,
  STUN_SERVERS,
  type IceRestartReason,
  type IceStatus,
  type IceTrace,
  type IceEndpoint,
  type IcePath,
  type IceProbe,
  type TransferSignals,
  type IceObservation,
} from '@local-party/shared'

const count = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= 999

function readChecks(checks: IceStatus['checks']) {
  if (
    !checks ||
    !count(checks.tested) ||
    !count(checks.responded) ||
    checks.responded > checks.tested ||
    (checks.incoming !== undefined && !count(checks.incoming)) ||
    !count(checks.succeeded)
  )
    return
  return {
    tested: checks.tested,
    responded: checks.responded,
    succeeded: checks.succeeded,
    ...(checks.incoming !== undefined && { incoming: checks.incoming }),
  }
}

// The room summary uses only server and code. Admin diagnostics also
// retain the browser message and the configured STUN endpoint.
export function readIceStatus(
  value: IceStatus,
  round: number,
): IceStatus | undefined {
  if (
    value?.round !== round ||
    !iceStates.includes(value.ice) ||
    !count(value.rejected) ||
    !Array.isArray(value.errors) ||
    value.errors.length > 8
  )
    return
  const errors: IceStatus['errors'] = []
  for (const error of value.errors) {
    if (
      !Number.isInteger(error?.server) ||
      error.server < -1 ||
      error.server >= STUN_SERVERS.length ||
      !Number.isInteger(error.code) ||
      error.code < 300 ||
      error.code > 799
    )
      return
    const url = STUN_SERVERS[error.server]
    errors.push({
      server: error.server,
      code: error.code,
      ...(url && { url }),
      ...(typeof error.text === 'string' &&
        error.text && { text: error.text.slice(0, 512) }),
    })
  }
  const status: IceStatus = {
    round,
    ice: value.ice,
    rejected: value.rejected,
    errors,
  }
  if (value.checks !== undefined) {
    const checks = readChecks(value.checks)
    if (!checks) return
    if (value.sampleAgeMs !== undefined) {
      if (
        !Number.isSafeInteger(value.sampleAgeMs) ||
        value.sampleAgeMs < 0 ||
        value.sampleAgeMs > 86400000
      )
        return
      status.sampleAgeMs = value.sampleAgeMs
    }
    status.checks = checks
  }
  return status
}

const time = (ms: number) =>
  Number.isSafeInteger(ms) && ms >= 0 && ms <= 86_400_000

function endpoint(value: IceEndpoint): IceEndpoint {
  const { family, kind, address, port } = value
  const validAddress =
    typeof address === 'string' &&
    address.length <= 253 &&
    (isIP(address) || /^(?:[a-z0-9_-]{1,63}\.)+local\.?$/i.test(address))
  return {
    ...(family && iceFamilies.includes(family) && { family }),
    ...(kind && iceKinds.includes(kind) && { kind }),
    ...(validAddress && { address }),
    ...(port !== undefined &&
      Number.isInteger(port) &&
      port >= 0 &&
      port <= 65535 && { port }),
  }
}

function path(value: IcePath): IcePath {
  return {
    local: endpoint(value.local),
    remote: endpoint(value.remote),
    ...(value.protocol &&
      iceProtocols.includes(value.protocol) && { protocol: value.protocol }),
  }
}

function readProbes(values: IceProbe[]) {
  if (!Array.isArray(values) || values.length > MAX_ICE_PROBES) return
  const probes: IceProbe[] = []
  for (const value of values) {
    if (!value?.local || !value.remote) return
    const probe: IceProbe = path(value)
    for (const key of iceProbeCounters) {
      const n = value[key]
      if (n === undefined) continue
      if (!Number.isSafeInteger(n) || n < 0) return
      probe[key] = n
    }
    if (!iceProbeCounters.some(key => probe[key])) return
    probes.push(probe)
  }
  return probes
}

// A bounded report for the two peers and admin diagnostics. Only rounds forwarded
// can be included. It must never change the live ICE state or retry budget.
export function readIceTrace(
  value: IceTrace,
  rounds: number[],
  receiver: boolean,
): IceTrace | undefined {
  if (
    !Array.isArray(value?.attempts) ||
    !value.attempts.length ||
    value.attempts.length > MAX_ICE_RESTARTS + 1
  )
    return
  const trace: IceTrace = { attempts: [] }
  if (value.rejected !== undefined) {
    if (!count(value.rejected)) return
    trace.rejected = value.rejected
  }
  for (const item of value.attempts) {
    if (
      !item ||
      !rounds.includes(item.round) ||
      trace.attempts.some(prev => prev.round === item.round) ||
      !Array.isArray(item.families) ||
      item.families.length > iceFamilies.length ||
      !Array.isArray(item.protocols) ||
      item.protocols.length > iceProtocols.length
    )
      return
    const peaks = readChecks(item.peaks)
    if (item.peaks !== undefined && !peaks) return
    const probes = item.probes && readProbes(item.probes)
    if (item.probes !== undefined && !probes) return
    trace.attempts.push({
      round: item.round,
      families: iceFamilies.filter(f => item.families.includes(f)),
      protocols: iceProtocols.filter(p => item.protocols.includes(p)),
      ...(item.round > 0 &&
        typeof item.mappingChanged === 'boolean' && {
          mappingChanged: item.mappingChanged,
        }),
      ...(peaks && { peaks }),
      ...(probes && { probes }),
      ...(probes?.length === MAX_ICE_PROBES &&
        item.moreProbes === true && { moreProbes: true }),
    })
  }
  const ready = value.ready
  if (ready !== undefined) {
    if (
      !ready?.local ||
      !ready.remote ||
      !time(ready.ms) ||
      !trace.attempts.some(item => item.round === ready.round)
    )
      return
    trace.ready = {
      round: ready.round,
      ms: ready.ms,
      ...path(ready),
    }
    const first = value.firstChunkMs
    if (receiver && first !== undefined && time(first) && first >= ready.ms)
      trace.firstChunkMs = first
  }
  return trace
}

export function formatIceStatus(side: string, status?: IceStatus) {
  if (!status) return side + ' · 未收到诊断'
  const { round, ice, errors, rejected, checks } = status
  const probes = checks
    ? `探测 ${checks.tested} 组，收到应答 ${checks.responded} 组，连通 ${checks.succeeded} 组`
    : '无路径统计'
  const stun = errors.map(({ server, code }) => {
    const name = STUN_SERVERS[server]?.split(':')[1] ?? '未识别服务'
    return `${name} ${code}`
  })
  const attempt = round === 0 ? '首轮' : `第 ${round} 次重试`
  return [
    `${side} · ${attempt} · ICE ${ice}`,
    probes,
    checks &&
      (checks.incoming === undefined
        ? '缺少对端探测统计'
        : `收到对端探测 ${checks.incoming} 组`),
    rejected && `累计拒绝 ${rejected} 个候选地址`,
    errors.length ? '累计 STUN 报错 ' + stun.join('、') : '未报告 STUN 错误',
  ]
    .filter(Boolean)
    .join('\n')
}

const restartLabels: Record<IceRestartReason, string> = {
  initial: '首轮检查未连通',
  gatherLimit: '仍在收集，已到等待上限',
  recheck: '重试后仍未连通',
  failed: '连接失败',
  disconnected: '持续断开',
  peer: '接收端请求',
  rejoin: '重新入房',
}

interface MappingTimes {
  first: number
  last: number
}

interface IceRound {
  round: number
  at: number
  reason?: IceRestartReason
  sender?: MappingTimes
  receiver?: MappingTimes
}

export interface TransferEvidence {
  taskId: string
  senderTrace?: IceTrace
  receiverTrace?: IceTrace
  senderBuild?: string
  receiverBuild?: string
  id: string
  signals?: TransferSignals
  senderIce?: IceObservation
  receiverIce?: IceObservation
  overlapUntil?: number
  waiting?: unknown
  iceRounds?: IceRound[]
}

// Called once per accepted offer. Keep at most three rounds, never addresses
// or free-form client text. Diagnostics must not affect offer forwarding.
export function recordOffer(
  transfer: TransferEvidence,
  round: number,
  reason?: IceRestartReason,
) {
  const entry: IceRound = { round, at: Date.now() }
  if (
    round &&
    typeof reason === 'string' &&
    Object.hasOwn(restartLabels, reason)
  )
    entry.reason = reason
  const rounds = (transfer.iceRounds ??= [])
  rounds.push(entry)
  return entry
}

export function recordMapping(
  transfer: TransferEvidence,
  round: number,
  side: 'sender' | 'receiver',
) {
  // An overlapping previous connection can still send its own candidates.
  const entry = transfer.iceRounds?.find(item => item.round === round)
  if (!entry) return
  const now = Date.now()
  const times = entry[side]
  if (times) times.last = now
  else entry[side] = { first: now, last: now }
}

export function formatIceTimeline(rounds: IceRound[]) {
  const start = rounds[0]!.at
  const elapsed = (at: number) => Math.max(0, at - start)
  function mapping(times?: MappingTimes) {
    if (!times) return '未见'
    return times.first === times.last
      ? String(elapsed(times.first))
      : elapsed(times.first) + '–' + elapsed(times.last)
  }
  return [
    '服务端时间（从首轮 offer 起，单位 ms）· 独立映射候选首次至末次',
    ...rounds.map(({ round, at, reason, sender, receiver }) => {
      const label = round ? '第 ' + round + ' 次重试' : '首轮'
      const trigger = reason ? '（' + restartLabels[reason] + '）' : ''
      return `${label} +${elapsed(at)}${trigger} · 发送端 ${mapping(sender)} / 接收端 ${mapping(receiver)}`
    }),
  ].join('\n')
}

export function pathEvidence({
  signals,
  senderIce,
  receiverIce,
}: TransferEvidence): { noResponse?: boolean; bothMapped?: boolean } {
  if (!signals) return {}
  const comparable = [senderIce, receiverIce].every(
    status => status?.round === signals.iceRestarts && status.checks,
  )
  const noResponse = [senderIce, receiverIce].every(
    status =>
      status &&
      status.round === signals.iceRestarts &&
      status.ice !== 'connected' &&
      status.ice !== 'completed' &&
      status.checks &&
      status.checks.tested > 0 &&
      !status.checks.responded &&
      !status.checks.succeeded,
  )
  const bothMapped =
    signals.senderMappedRound === signals.iceRestarts &&
    signals.receiverMappedRound === signals.iceRestarts
  return { ...(comparable && { noResponse }), bothMapped }
}
