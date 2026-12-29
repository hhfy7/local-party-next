import type { IceStatus, TransferCheckpoint } from '@local-party/shared'
import type { TransferView } from './TransferSession'
import type { FileSender } from './FileSender'
import type { FileReceiver } from './FileReceiver'

export const observations: Record<TransferCheckpoint, string> = {
  description: '双方还没完成连接协商，视频尚未开始传输',
  local_candidates: '还没找到可尝试的网络地址',
  remote_candidates: '还没收到可用的对端网络地址',
  host_only: '目前只看到双方的本机地址，还没找到直连路径',
  ice: '双方已交换网络地址，还没找到可用的直连路径',
  channel: '网络已连通，文件通道还没打开',
  interrupted: '已建立的直连中断了',
  send: '文件通道已打开，发送端还没发出第一片',
  ack: '发送端已提交分片，仍在等接收端确认写入',
  first_chunk: '文件通道已打开，接收端还没收到第一片',
  next_chunk: '已写入部分视频，仍在等下一片',
  write: '接收端已收到分片，仍在等本机写入',
  commit: '接收端已收齐，仍在校验或保存文件',
  receipt: '发送端已提交全部分片，仍在等接收结果',
}

// Current descriptions include both embedded and subsequently applied candidates.
// The room-wide failure message only includes types. Endpoint details are
// carried separately in the participants' IceTrace.
function candidates(description: RTCSessionDescription | null) {
  const types = new Set<string>()
  for (const match of (description?.sdp ?? '').matchAll(
    /^a=candidate:.*? typ (host|srflx|prflx|relay)\b/gm,
  ))
    types.add(match[1]!)
  return [...types]
}

export function inspectTransfer(
  view: TransferView,
  pc: RTCPeerConnection,
  channel: RTCDataChannel | undefined,
  sender: FileSender | undefined,
  receiver: FileReceiver | undefined,
  stunErrors: IceStatus['errors'],
) {
  const local = candidates(pc.localDescription)
  const remote = candidates(pc.remoteDescription)
  const localMapped = local.includes('srflx')
  const remoteMapped = remote.includes('srflx')
  const queued = sender?.bytesQueued ?? receiver?.bytesQueued ?? 0
  const ice = pc.iceConnectionState
  function waitingFor(): TransferCheckpoint {
    if (view.phase === 'connecting') {
      if (!pc.localDescription || !pc.remoteDescription) return 'description'
      if (
        ice === 'connected' ||
        ice === 'completed' ||
        pc.connectionState === 'connected'
      )
        return 'channel'
      if (!local.length) return 'local_candidates'
      if (!remote.length) return 'remote_candidates'
      if ([...local, ...remote].every(type => type === 'host'))
        return 'host_only'
      return 'ice'
    }
    if (view.phase === 'confirming')
      return view.direction === 'send' ? 'receipt' : 'commit'
    if (
      ice === 'failed' ||
      ice === 'disconnected' ||
      pc.connectionState === 'failed' ||
      channel?.readyState === 'closed'
    )
      return 'interrupted'
    const started = queued > (view.reused ?? 0)
    if (sender) return started ? 'ack' : 'send'
    if (!started) return 'first_chunk'
    return queued > (receiver?.bytesReceived ?? 0) ? 'write' : 'next_chunk'
  }
  const checkpoint = waitingFor()
  const side = view.direction === 'send' ? '发送端' : '接收端'
  const peer = view.direction === 'receive' ? '发送端' : '接收端'
  // Host candidates can be routable (e.g. IPv6). Describe the current
  // observation without assuming which NAT or network blocked the path.
  const hostOnly = (types: string[]) =>
    types.length === 1 && types[0] === 'host'
  const missingMapping =
    checkpoint !== 'ice'
      ? undefined
      : hostOnly(remote) && localMapped
        ? peer
        : hostOnly(local) && remoteMapped
          ? side
          : undefined
  const details = [
    `SDP 本机 ${pc.localDescription?.type ?? '无'} / 对端 ${pc.remoteDescription?.type ?? '无'}`,
    `候选 本机 ${local.join('+') || '无'} / 对端 ${remote.join('+') || '无'}`,
    `收集 ${pc.iceGatheringState ?? '未知'} · ICE ${ice ?? '未知'} · 连接 ${pc.connectionState} · 通道 ${channel?.readyState ?? '未创建'}`,
  ]
  if (stunErrors.length)
    details.push(
      'STUN 错误码 ' + [...new Set(stunErrors.map(e => e.code))].join('/'),
    )
  if (view.phase !== 'connecting')
    details.push(
      view.direction === 'send'
        ? `已提交 ${queued} B · 通道缓冲 ${channel?.bufferedAmount ?? 0} B`
        : `已到达 ${queued} B · 已写入 ${receiver?.bytesReceived ?? 0} B`,
    )
  return {
    checkpoint,
    localMapped,
    remoteMapped,
    missingMapping,
    observation:
      checkpoint === 'channel' && channel?.readyState === 'open'
        ? '文件通道已打开，正在等待双方确认'
        : missingMapping
          ? `本轮只看到${missingMapping}的主机地址，另一端已取得网络映射地址，仍未连通`
          : checkpoint === 'local_candidates' ||
              checkpoint === 'remote_candidates'
            ? side + observations[checkpoint]
            : observations[checkpoint],
    details: details.join('\n'),
  }
}

// Count paths, not packets. A missing counter does not mean zero responses.
export function summarizeChecks(stats: RTCStatsReport): IceStatus['checks'] {
  let hasPair = false
  let incoming = 0
  let hasIncoming = true
  let tested = 0
  let responded = 0
  let succeeded = 0
  for (const stat of stats.values()) {
    if (stat.type !== 'candidate-pair') continue
    hasPair = true
    if (stat.state === 'succeeded') succeeded++
    if (stat.requestsSent == null || stat.responsesReceived == null)
      return undefined
    // An incoming check is independent of the reply to our own request.
    if (stat.requestsReceived == null) hasIncoming = false
    else if (stat.requestsReceived > 0) incoming++
    if (stat.requestsSent > 0) {
      tested++
      if (stat.responsesReceived > 0) responded++
    }
  }
  // Chromium may discard failed pairs before the connection deadline.
  // An empty report must not erase the last sample for this round.
  if (!hasPair) return undefined
  return {
    tested,
    responded,
    succeeded,
    ...(hasIncoming && (tested || incoming) && { incoming }),
  }
}
