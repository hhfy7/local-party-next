import {
  iceStates,
  STUN_SERVERS,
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

export interface TransferEvidence {
  id: string
  signals?: TransferSignals
  senderIce?: IceObservation
  receiverIce?: IceObservation
  overlapUntil?: number
  waiting?: unknown
  retryAt?: number[]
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
