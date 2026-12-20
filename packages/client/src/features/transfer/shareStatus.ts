import { isActiveShare, type ShareMessage } from '@local-party/shared'
import type { TransferView } from './TransferSession'
import { observations } from './transferDiagnostics'

// A room receipt may arrive while this tab is still closing the file.
function displayPhase(
  message: ShareMessage,
  view: TransferView | undefined,
  historical: boolean,
) {
  if (view) {
    const { phase, direction } = view
    if (isActiveShare(message) || phase === 'saved' || phase === 'discarded')
      return phase
    if (
      direction === 'receive' &&
      (phase === 'settling' || phase === 'awaiting')
    )
      return phase
  }
  return historical ? 'history' : message.state.status
}

function feedback(
  message: ShareMessage,
  view: TransferView | undefined,
  failed: boolean,
) {
  const failure =
    failed && message.state.status === 'failed' ? message.state : undefined
  const { reason, details: remoteDetails } = failure ?? view ?? {}
  // These observations belong to this tab, never to the room message.
  const details = [
    failed && remoteDetails,
    view?.iceDetails,
    view?.wakeLock && '屏幕常亮 · ' + view.wakeLock,
    view?.localDetails,
  ]
    .filter(Boolean)
    .join('\n')
  const checkpoint = failure?.checkpoint
  const interrupted =
    failure?.step === 'transferring' || failure?.failure === 'disconnected'
  // The room report includes general troubleshooting advice. Only a pending
  // write is evidence to suggest checking storage on the receiving device.
  let summary = reason
  if (
    failure?.failure === 'timeout' &&
    checkpoint &&
    (interrupted || failure.step === 'confirming')
  ) {
    if (checkpoint === 'ack') summary = '发送端未收到写入确认。'
    else if (checkpoint === 'write')
      summary =
        view?.direction === 'receive'
          ? '本机写入超时，请检查可用空间。'
          : '接收端未能及时完成写入。'
    else summary = observations[checkpoint] + '。'
  }
  const fileError =
    failed && summary === view?.fileError ? undefined : view?.fileError
  const report =
    details &&
    [reason, fileError !== reason && fileError, details]
      .filter(Boolean)
      .join('\n')
  return {
    summary,
    interrupted,
    fileError,
    report,
    details: summary === reason ? details : report,
  }
}

export function shareStatus(
  message: ShareMessage,
  view: TransferView | undefined,
  historical: boolean,
) {
  const phase = displayPhase(message, view, historical)
  const label = {
    offered: '等待回应',
    invited: '收到视频分享',
    waiting: '等待对方接受',
    accepted: '已接受分享',
    preparing: '正在准备接收',
    queued: '等待发送槽位',
    connecting:
      view?.recovery === 'ice' || view?.delay
        ? '正在尝试其他连接方式'
        : '正在连接对方',
    transferring: view?.direction === 'send' ? '正在发送' : '正在接收',
    confirming: view?.direction === 'send' ? '等待接收结果' : '正在校验与保存',
    settling: '正在确认结果',
    awaiting: '文件已校验，等待房间确认',
    discarded: '本机未保留影片',
    saved: '本机已保存',
    history: '曾接收，本机未打开',
    completed: '视频传输完成',
    rejected: '分享已被拒绝',
    cancelled: '分享已取消',
    failed: '传输失败',
  }[phase]
  const measured =
    view &&
    (phase === 'transferring' ||
      phase === 'confirming' ||
      ((phase === 'settling' || phase === 'awaiting') && view.bytes > 0))
  const percent = measured
    ? Math.min(99, Math.floor((100 * view.bytes) / message.size))
    : undefined
  const canCancel =
    !!view &&
    isActiveShare(message) &&
    [
      'waiting',
      'preparing',
      'queued',
      'connecting',
      'transferring',
      'confirming',
    ].includes(phase)
  const status =
    canCancel && view.recovery === 'room'
      ? '等待重新连接房间'
      : canCancel && view.recovery === 'ice' && phase !== 'connecting'
        ? '网络暂时中断，正在恢复'
        : label
  // Rate samples describe the transfer, never the subsequent disk or room wait.
  const speed =
    phase === 'transferring' &&
    !view?.delay &&
    !view?.recovery &&
    view?.bytesPerSecond &&
    view.bytes < message.size
      ? view.bytesPerSecond
      : undefined
  return {
    phase,
    status,
    percent,
    speed,
    canCancel,
    ...feedback(message, view, phase === 'failed'),
  }
}
