import './share-card.css'
import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useStore } from 'zustand'
import {
  activeShareFor,
  isMatched,
  formatDuration,
  isActiveShare,
  type ShareMessage,
} from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { formatFileSize } from '@/utils/fileHelpers'
import { MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import { ShareContext } from './shareContext'
import { observations } from './transferDiagnostics'

function StorageHint({ size }: { size: number }) {
  const [available, setAvailable] = useState<number>()
  useEffect(() => {
    let mounted = true
    void navigator.storage
      ?.estimate?.()
      .then(({ quota, usage }) => {
        if (mounted && quota !== undefined && usage !== undefined)
          setAvailable(Math.max(0, quota - usage))
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])
  return (
    <p className="text-muted text-xs">
      {available !== undefined && available < size
        ? `浏览器估计可用 ${formatFileSize(available)}，小于影片大小。${window.showSaveFilePicker ? '建议选择保存位置。' : '可以释放空间，或通过系统传送后在房间选片。'}`
        : '普通接收需要足够的浏览器临时存储空间。'}
    </p>
  )
}

function TransferDetails({
  report,
  details,
  failed,
}: {
  failed: boolean
  report: string
  details: string
}) {
  const [open, setOpen] = useState(false)
  const [copyStatus, setCopyStatus] = useState<'copied' | 'manual'>()

  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (open) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])

  async function copy() {
    try {
      await navigator.clipboard.writeText(report)
      setCopyStatus('copied')
    } catch {
      setOpen(true)
      setCopyStatus('manual')
    }
  }

  return (
    <div ref={panel} className="share-details">
      <div className="flex items-center justify-between">
        <button
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            setCopyStatus(undefined)
          }}
        >
          传输详情
        </button>
        {(failed || open) && <button onClick={copy}>复制详情</button>}
      </div>
      {copyStatus && (
        <p role="status">
          {copyStatus === 'copied'
            ? '已复制'
            : '复制失败，请手动选择下方文字复制。'}
        </p>
      )}
      {open && (
        <p className="share-report text-body wrap-anywhere whitespace-pre-wrap select-text">
          {copyStatus === 'manual' ? report : details}
        </p>
      )}
    </div>
  )
}

export const ShareCard = memo(function ShareCard({
  message,
  time,
}: {
  message: ShareMessage
  time: string
}) {
  const context = useContext(ShareContext)!
  const { viewStore, actions } = context.p2p
  const view = useStore(viewStore, state =>
    state.views.find(item => item.id === message.transferId),
  )
  const peer = useAppStore(s => {
    if (
      message.state.status !== 'failed' ||
      !context.matchesVideo ||
      s.media.revision !== message.revision ||
      !s.connected ||
      !s.currentUser ||
      s.currentUser.id !== s.hostId ||
      activeShareFor(s.messages, message.recipientClientId)
    )
      return
    return s.users.find(
      user =>
        !user.awaitingReceipt &&
        user.clientId === message.recipientClientId &&
        user.id !== s.hostId &&
        !isMatched(user, s.media),
    )?.id
  })
  const order = useAppStore(s => {
    let number = 1
    for (const item of s.messages) {
      if (item.id === message.id) break
      if (
        item.type === 'share' &&
        item.recipient === message.recipient &&
        Math.floor(item.timestamp / 1000) ===
          Math.floor(message.timestamp / 1000)
      )
        number++
    }
    return number
  })
  const historical = useAppStore(
    s =>
      message.state.status === 'completed' &&
      s.currentUser?.clientId === message.recipientClientId &&
      (!context.matchesVideo || s.media.revision !== message.revision),
  )
  const phase =
    view &&
    (isActiveShare(message) ||
      view.phase === 'saved' ||
      view.phase === 'discarded' ||
      (view.direction === 'receive' &&
        (view.phase === 'settling' || view.phase === 'awaiting')))
      ? view.phase
      : historical
        ? 'history'
        : message.state.status
  const canOpen = useAppStore(
    s =>
      (phase === 'failed' || phase === 'saved' || phase === 'discarded') &&
      s.connected &&
      !!s.currentUser &&
      s.currentUser.id !== s.hostId &&
      s.currentUser.clientId === message.recipientClientId &&
      s.media.source?.kind === 'file' &&
      s.media.revision === message.revision &&
      !context.matchesVideo &&
      !activeShareFor(s.messages, message.recipientClientId),
  )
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
      (phase === 'settling' && view.bytes > 0))
  const percent = measured
    ? Math.min(99, Math.floor((100 * view.bytes) / message.size))
    : undefined
  const failure = message.state.status === 'failed' ? message.state : undefined
  const { reason, details: remoteDetails } = failure ?? view ?? {}
  // These observations belong to this tab, never to the room message.
  const details = [
    phase === 'failed' && remoteDetails,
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
  const report = details && [reason, details].filter(Boolean).join('\n')
  const canCancel =
    view &&
    isActiveShare(message) &&
    ![
      'invited',
      'settling',
      'awaiting',
      'discarded',
      'saved',
      'failed',
      'cancelled',
      'rejected',
      'completed',
    ].includes(phase)
  return (
    <section
      id={'share-' + message.id}
      data-message-id={message.id}
      data-phase={phase}
      tabIndex={-1}
      aria-label={`文件传输，分享给 ${message.recipient}，${time}${order > 1 ? '，第 ' + order + ' 笔' : ''}`}
      className="share-card"
    >
      <div className="share-byline">
        <span>
          <b>{message.sender}</b> 分享给 <b>{message.recipient}</b>
        </span>
        <time dateTime={new Date(message.timestamp).toISOString()}>{time}</time>
      </div>
      <div className="share-file">
        <div
          className="share-ring"
          role={percent === undefined ? undefined : 'progressbar'}
          aria-label={percent === undefined ? undefined : '文件传输进度'}
          aria-valuenow={percent}
          aria-valuemin={percent === undefined ? undefined : 0}
          aria-valuemax={percent === undefined ? undefined : 100}
        >
          {percent !== undefined ? (
            <>
              <svg aria-hidden="true" viewBox="0 0 48 48" fill="none">
                <circle
                  cx="24"
                  cy="24"
                  r="21"
                  stroke="var(--line)"
                  strokeWidth="2.5"
                />
                <circle
                  className="share-arc"
                  cx="24"
                  cy="24"
                  r="21"
                  pathLength="100"
                  strokeDasharray="100"
                  strokeDashoffset={100 - percent}
                  transform="rotate(-90 24 24)"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
              <span>
                {percent}
                <small>%</small>
              </span>
            </>
          ) : (
            <ControlIcon name={phase === 'completed' ? 'check' : 'film'} />
          )}
        </div>
        <div className="min-w-0">
          <p className="share-status" role="status">
            {canCancel && view.recovery === 'room'
              ? '等待重新连接房间'
              : canCancel && view.recovery === 'ice' && phase !== 'connecting'
                ? '网络暂时中断，正在恢复'
                : label}
          </p>
          <div className="share-meta">
            <span className="share-name" title={message.content}>
              {message.content}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatFileSize(message.size)}</span>
          </div>
        </div>
      </div>
      {phase === 'invited' && (
        <div className="share-decision">
          {view?.reason && <p role="alert">{view.reason}</p>}
          {message.size > MEMORY_TRANSFER_LIMIT && (
            <StorageHint size={message.size} />
          )}
          {message.size > MEMORY_TRANSFER_LIMIT &&
            window.showSaveFilePicker && (
              <button
                className="mb-2 w-full"
                onClick={() => actions.acceptTransfer(message.transferId, true)}
              >
                选择保存位置并接收
              </button>
            )}
          <div className="flex gap-2">
            <button
              className="share-accept"
              onClick={() => actions.acceptTransfer(message.transferId)}
            >
              接受
            </button>
            <button onClick={() => actions.rejectTransfer(message.transferId)}>
              拒绝
            </button>
          </div>
        </div>
      )}
      {measured && (
        <p className="text-muted text-xs">
          已确认 {formatFileSize(view.bytes)} / {formatFileSize(message.size)}
        </p>
      )}
      {canCancel && view.delay && view.recovery !== 'room' && (
        <p className="text-muted mt-1 text-xs" aria-live="polite">
          {phase === 'connecting'
            ? '已等待至少 15 秒，视频还没开始传。无需再次接受。'
            : view.delay + '。已等待至少 15 秒，仍在尝试。'}
          {view.direction === 'receive' &&
            view.delay === observations.write &&
            '请检查本机可用空间。'}
        </p>
      )}
      {canCancel && (
        <div className="share-actions">
          {measured && view.bytesPerSecond && !view.delay && !view.recovery ? (
            <span
              title={
                formatFileSize(view.bytes) +
                ' / ' +
                formatFileSize(message.size)
              }
            >
              {view.bytesPerSecond < 1
                ? '小于 1 B'
                : formatFileSize(view.bytesPerSecond)}
              /s · 余{' '}
              {formatDuration(
                Math.ceil((message.size - view.bytes) / view.bytesPerSecond),
              )}
            </span>
          ) : null}
          <button onClick={() => actions.cancelTransfer(message.transferId)}>
            取消传输
          </button>
        </div>
      )}
      {(phase === 'saved' || phase === 'discarded') && <p>{view?.reason}</p>}
      {phase === 'failed' && (
        <div className="share-failure">
          {summary && <p>{summary}</p>}
          {interrupted && <p>重新分享会从头传输。</p>}
          {peer && (
            <button
              className="share-recover"
              onClick={() => context.retry(peer)}
            >
              重新分享当前视频
            </button>
          )}
        </div>
      )}
      {canOpen && context.openSameFile && (
        <button className="share-recover" onClick={context.openSameFile}>
          打开同一文件
        </button>
      )}
      {details && report ? (
        <TransferDetails
          failed={phase === 'failed'}
          report={report}
          details={summary === reason ? details : report}
        />
      ) : null}
    </section>
  )
})
