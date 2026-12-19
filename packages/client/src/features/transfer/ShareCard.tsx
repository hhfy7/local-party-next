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
  type ShareMessage,
} from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { formatFileSize } from '@/utils/fileHelpers'
import { canChooseDestination, MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import { useResume } from './useResume'
import { supportsResume } from './resumeStore'
import { ResumeActions } from './ResumeActions'
import { ShareContext } from './shareContext'
import { shareStatus } from './shareStatus'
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
        : supportsResume()
          ? '普通接收使用浏览器暂存。支持续传时，中断后最多保留 30 分钟。'
          : '当前浏览器仅支持本页接收，刷新后需要从头接收。'}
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
  const {
    phase,
    status,
    percent,
    canCancel,
    summary,
    interrupted,
    fileError,
    report,
    details,
  } = shareStatus(message, view, historical)
  const checkpoint = useResume(message, phase)
  const resume = checkpoint?.missing ? null : checkpoint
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
            {status}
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
      {phase === 'invited' && view?.reason && <p role="alert">{view.reason}</p>}
      {phase === 'invited' && checkpoint?.missing && !view?.reason && (
        <p role="alert">本机暂存已丢失，请从头接收。</p>
      )}
      {phase === 'invited' && resume === undefined && <p>正在检查本机暂存…</p>}
      {phase === 'invited' && resume === null && (
        <div className="share-decision">
          {message.size > MEMORY_TRANSFER_LIMIT && (
            <StorageHint size={message.size} />
          )}
          {canChooseDestination(message.size) && (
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
      {resume && (
        <ResumeActions
          key={resume.transferId + phase}
          record={resume}
          invitation={phase === 'invited' ? message.transferId : undefined}
        />
      )}
      {view && !!view.reused && (
        <p className="text-muted text-xs">
          复用 {formatFileSize(view.reused)} · 本次新增{' '}
          {formatFileSize(view.bytes - view.reused)}
        </p>
      )}
      {phase === 'preparing' && view?.reason && <p>{view.reason}</p>}
      {view && percent !== undefined && (
        <p className="text-muted text-xs">
          已确认 {formatFileSize(view.bytes)} / {formatFileSize(message.size)}
        </p>
      )}
      {canCancel && view?.delay && view.recovery !== 'room' && (
        <p className="text-muted mt-1 text-xs" aria-live="polite">
          {phase === 'connecting'
            ? '已等待至少 15 秒，视频还没开始传。无需再次接受。'
            : view.delay + '。已等待至少 15 秒，仍在尝试。'}
          {view.direction === 'receive' &&
            view.delay === observations.write &&
            '请检查本机可用空间。'}
        </p>
      )}
      {canCancel && view && (
        <div className="share-actions">
          {percent !== undefined &&
          view.bytesPerSecond &&
          !view.delay &&
          !view.recovery ? (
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
      {fileError && <p>{fileError}</p>}
      {phase === 'failed' && (
        <div className="share-failure">
          {summary && <p>{summary}</p>}
          {interrupted && message.size <= MEMORY_TRANSFER_LIMIT && (
            <p>重新分享会从头传输。</p>
          )}
          {resume && <p>收到房主的新邀请后，点「继续接收」。</p>}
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
          details={details}
        />
      ) : null}
    </section>
  )
})
