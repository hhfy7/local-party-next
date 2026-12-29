import {
  MAX_ICE_RESTARTS,
  type IceAttempt,
  type IceEndpoint,
  type IceProbe,
  type IceReceipt,
  type IceTrace,
} from '@local-party/shared'

function label(round: number) {
  return round === 0 ? '首轮' : `第 ${round} 次重试`
}

export function channelLabel(round: number, overlap: boolean) {
  const backup = overlap && round === MAX_ICE_RESTARTS
  return `文件通道 · ${backup ? '备用连接' : '原连接'}（${label(round)}）`
}

function describe(side: string, trace: IceTrace | undefined, round: number) {
  const attempt = trace?.attempts.find(item => item.round === round)
  if (!attempt) return side + (trace ? ' · 本轮未采样' : ' · 未收到诊断')
  const { families, protocols, peaks, mappingChanged } = attempt
  const ready = trace?.ready?.round === round
  const outcome =
    ready && !peaks?.succeeded
      ? '文件通道已就绪，采样未见成功状态'
      : '连通 ' + (peaks?.succeeded ?? '未知')
  return [
    side,
    peaks
      ? `发出 ${peaks.tested} / 收到对端 ${peaks.incoming ?? '未知'} / 应答 ${peaks.responded} / ${outcome}`
      : (ready ? '文件通道已就绪，' : '') +
        (attempt.probes?.length ? '峰值统计不全' : '无路径统计'),
    families.join('+') || '地址族未知',
    protocols.join('+') || '协议未知',
    round > 0 && '映射' + mapping(mappingChanged),
  ]
    .filter(Boolean)
    .join(' · ')
}

function address(endpoint: IceEndpoint) {
  const { address, port } = endpoint
  const host = address?.includes(':') ? '[' + address + ']' : address
  return (host || '地址未知') + ':' + (port ?? '未知')
}

// A path is counted once per category, even if multiple samples saw it.
function groups(probes: IceProbe[], field: 'kind' | 'family') {
  const entries = new Map<string, IceProbe[]>()
  for (const probe of probes) {
    const key = probe.remote[field] ?? '未知'
    const group = entries.get(key) ?? []
    group.push(probe)
    entries.set(key, group)
  }
  return Array.from(entries, ([name, group]) => {
    const counts = (
      ['requestsSent', 'requestsReceived', 'responsesReceived'] as const
    ).map(key => {
      const observed = group.filter(p => p[key]).length
      if (group.every(p => p[key] !== undefined)) return observed
      return observed ? '≥' + observed : '未知'
    })
    return name + ' ' + counts.join('/')
  }).join(' · ')
}

function probeLines(side: string, trace: IceTrace | undefined, round: number) {
  const attempt = trace?.attempts.find(item => item.round === round)
  if (!attempt) return []
  const { probes, moreProbes } = attempt
  const title = label(round) + ' · ' + side
  if (!probes?.length) return [title + ' · 未采到路径收发明细']
  return [
    title + (moreProbes ? ' · 仅列前 ' + probes.length + ' 组' : ''),
    '按对端类型 · ' + groups(probes, 'kind'),
    '按对端地址族 · ' + groups(probes, 'family'),
    ...probes.flatMap(p => [
      `${p.protocol ?? '协议未知'} · ${p.local.kind ?? '未知'} ${address(p.local)} → ${p.remote.kind ?? '未知'} ${address(p.remote)}`,
      `发出 ${p.requestsSent ?? '未知'} / 入站 ${p.requestsReceived ?? '未知'} / 收应答 ${p.responsesReceived ?? '未知'} / 发送应答 ${p.responsesSent ?? '未知'}`,
    ]),
  ]
}

function mapping(changed: IceAttempt['mappingChanged']) {
  if (changed === undefined) return '无法比较'
  return changed ? '有变化' : '未见变化'
}

export function iceReport(
  own: IceTrace,
  sending: boolean,
  overlap: boolean,
  receipt?: IceReceipt,
  completed = false,
) {
  const sender = sending ? own : receipt?.peer
  const receiver = sending ? receipt?.peer : own
  const details = describeIceTraces(sender, receiver, overlap, receipt?.rounds)
  if (!completed || !receipt) return details
  return [
    details,
    `发送端版本 ${receipt.senderBuild} · 接收端版本 ${receipt.receiverBuild}`,
    '任务编号 ' + receipt.taskId,
  ]
    .filter(Boolean)
    .join('\n')
}

export function describeIceTraces(
  sender: IceTrace | undefined,
  receiver: IceTrace | undefined,
  overlap: boolean,
  offeredRounds?: number[],
) {
  const a = sender?.ready
  const b = receiver?.ready
  const rounds = new Set([
    ...(offeredRounds ?? []),
    ...(sender?.attempts.map(item => item.round) ?? []),
    ...(receiver?.attempts.map(item => item.round) ?? []),
  ])
  if (!rounds.size) return
  const lines: string[] = []
  if (a && b && a.round !== b.round) {
    lines.push(
      `建连记录不一致 · 发送端 ${label(a.round)} / 接收端 ${label(b.round)}`,
    )
  } else if (a || b) {
    const round = (a ?? b)!.round
    lines.push(channelLabel(round, overlap))
    // NAT can give the two endpoints different views of the same pair.
    for (const [side, ready] of [
      ['发送端', a],
      ['接收端', b],
    ] as const) {
      if (!ready) continue
      const { local, remote, protocol } = ready
      lines.push(
        `${side}选中路径（本机 → 对端）· ${local.family ?? '未知'} → ${remote.family ?? '未知'} · ${protocol ?? '协议未知'} · ${local.kind ?? '未知'} → ${remote.kind ?? '未知'}`,
      )
      if (
        local.address ||
        remote.address ||
        local.port !== undefined ||
        remote.port !== undefined
      )
        lines.push(address(local) + ' → ' + address(remote))
    }
    lines.push(
      '以下耗时从各端开始建连算起',
      `通道就绪 · 发送端 ${a ? a.ms + ' ms' : '未知'} / 接收端 ${b ? b.ms + ' ms' : '未知'}`,
      `接收端首片 · ${receiver?.firstChunkMs === undefined ? '未观察到' : receiver.firstChunkMs + ' ms'}`,
    )
  } else lines.push('未观察到文件通道就绪')
  lines.push(
    '备用连接 · ' + (overlap ? '已启动' : '未观察到启动'),
    '各轮探测峰值（组）· 本端候选 · 映射与前一轮比较',
  )
  const ordered = [...rounds].sort((x, y) => x - y)
  for (const round of ordered) {
    lines.push(
      label(round),
      describe('发送端', sender, round),
      describe('接收端', receiver, round),
    )
  }
  if (sender?.rejected !== undefined || receiver?.rejected !== undefined)
    lines.push(
      `累计拒绝候选 · 发送端 ${sender?.rejected ?? '未知'} / 接收端 ${receiver?.rejected ?? '未知'}`,
    )
  const paths = ordered.flatMap(round => [
    ...probeLines('发送端', sender, round),
    ...probeLines('接收端', receiver, round),
  ])
  if (paths.length)
    lines.push(
      '',
      '实际探测路径（本机 → 对端）',
      '分组数字依次为发出请求 / 收到请求 / 收到应答的路径组数。每条路径下方为累计次数。',
      ...paths,
    )
  return lines.join('\n')
}
