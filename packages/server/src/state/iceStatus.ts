import {
  iceStates,
  STUN_SERVERS,
  type IceRestartReason,
  type IceStatus,
  type TransferSignals,
  type IceObservation,
} from '@local-party/shared'

const count = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= 999

// These reports come from browsers and will be visible to the whole room.
// Rebuild the allowed fields. Never retain raw WebRTC stats or URLs.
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
    errors.push({ server: error.server, code: error.code })
  }
  const status: IceStatus = {
    round,
    ice: value.ice,
    rejected: value.rejected,
    errors,
  }
  if (value.checks !== undefined) {
    const checks = value.checks
    if (
      !checks ||
      !count(checks.tested) ||
      !count(checks.responded) ||
      checks.responded > checks.tested ||
      (checks.incoming !== undefined && !count(checks.incoming)) ||
      !count(checks.succeeded)
    )
      return
    if (value.sampleAgeMs !== undefined) {
      if (
        !Number.isSafeInteger(value.sampleAgeMs) ||
        value.sampleAgeMs < 0 ||
        value.sampleAgeMs > 86400000
      )
        return
      status.sampleAgeMs = value.sampleAgeMs
    }
    status.checks = {
      tested: checks.tested,
      responded: checks.responded,
      succeeded: checks.succeeded,
      ...(checks.incoming !== undefined && { incoming: checks.incoming }),
    }
  }
  return status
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
