import {
  MAX_ICE_RESTARTS,
  type IceAttempt,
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
  return [
    side,
    peaks
      ? `发出 ${peaks.tested} / 收到对端 ${peaks.incoming ?? '未知'} / 应答 ${peaks.responded} / 连通 ${peaks.succeeded}`
      : '无路径统计',
    families.join('+') || '地址族未知',
    protocols.join('+') || '协议未知',
    round > 0 && '映射' + mapping(mappingChanged),
  ]
    .filter(Boolean)
    .join(' · ')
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
  const a = sender?.ready
  const b = receiver?.ready
  const rounds = new Set([
    ...(receipt?.rounds ?? []),
    ...own.attempts.map(item => item.round),
    ...(receipt?.peer?.attempts.map(item => item.round) ?? []),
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
  for (const round of [...rounds].sort((x, y) => x - y)) {
    lines.push(
      label(round),
      describe('发送端', sender, round),
      describe('接收端', receiver, round),
    )
  }
  if (completed && receipt)
    lines.push(
      `发送端版本 ${receipt.senderBuild} · 接收端版本 ${receipt.receiverBuild}`,
      '分享日志编号 ' + receipt.logRef,
    )
  return lines.join('\n')
}
