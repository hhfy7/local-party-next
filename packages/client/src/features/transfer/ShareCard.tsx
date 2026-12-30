import { MemberName } from '@/components/ui/MemberName'
import './share-card.css'
import {
  memo,
  type MouseEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useStore } from 'zustand'
import {
  activeShareFor,
  formatDuration,
  type ShareMessage,
} from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { publicationIntent } from '@/features/player/localMedia'
import { shareEligibility } from './shareEligibility'
import { formatFileSize } from '@/utils/fileHelpers'
import { canChooseDestination, MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import { useResume } from './useResume'
import { supportsResume } from './resumeStore'
import { ResumeActions } from './ResumeActions'
import { ShareContext } from './shareContext'
import { shareStatus } from './shareStatus'
import { observations } from './transferDiagnostics'

function SendQueue({ revision }: { revision: number }) {
  const { viewStore } = useContext(ShareContext)!.p2p
  // Subscribe only on the host's queued cards, without rerendering on byte updates.
  const counts = useStore(viewStore, ({ views }) => {
    let sending = 0
    let queued = 0
    for (const item of views) {
      if (item.revision !== revision || item.direction !== 'send') continue
      if (item.phase === 'transferring' && !item.recovery && !item.delay)
        sending++
      if (item.phase === 'queued') queued++
    }
    return (sending ? sending + ' 人传输，' : '') + queued + ' 人排队'
  })
  return <>{counts}。</>
}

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
  hasTrace,
}: {
  failed: boolean
  hasTrace: boolean
  report: string
  details: string
}) {
  const [open, setOpen] = useState(false)
  const [copyStatus, setCopyStatus] = useState<'copied' | { manual: string }>()
  const attempt = useRef(0)

  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const log = panel.current?.closest('[role="log"]')
    if (!open || !panel.current || !log) return
    // Reveal the start of a long report without losing the close/copy buttons.
    const bounds = log.getBoundingClientRect()
    const box = panel.current.getBoundingClientRect()
    const space = box.top - bounds.top - 4
    log.scrollTop += Math.min(
      space,
      Math.max(0, box.bottom - bounds.bottom + 4),
    )
  }, [open])

  async function copy() {
    const id = ++attempt.current
    try {
      await navigator.clipboard.writeText(report)
      if (id === attempt.current) setCopyStatus('copied')
    } catch {
      if (id !== attempt.current) return
      setOpen(true)
      setCopyStatus({ manual: report })
    }
  }

  return (
    <div ref={panel} className="share-details">
      <div className="flex items-center justify-between">
        <button
          aria-expanded={open}
          onClick={() => {
            attempt.current++
            setOpen(!open)
            setCopyStatus(undefined)
          }}
        >
          传输详情
        </button>
        {(failed || open) && <button onClick={copy}>复制详情</button>}
      </div>
      {hasTrace && (failed || open) && (
        <p>详情可能包含双方的 IP 地址和端口，复制后请谨慎分享。</p>
      )}
      {copyStatus && (
        <p role="status">
          {copyStatus === 'copied'
            ? '已复制'
            : '复制失败，请手动选择下方文字复制。'}
        </p>
      )}
      {open && (
        <p
          className="share-report text-body wrap-anywhere whitespace-pre-wrap select-text"
          aria-live="off"
        >
          {typeof copyStatus === 'object' ? copyStatus.manual : details}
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
      !publicationIntent(s)
    )
      return
    return s.users.find(
      user =>
        user.clientId === message.recipientClientId &&
        shareEligibility(user, s) === 'eligible',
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
    percent: transferred,
    speed,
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
  const card = useRef<HTMLElement>(null)
  function retainFocus(event: MouseEvent) {
    // Keyboard activation removes its own button. Keep the next Tab in this card.
    if (event.detail === 0) card.current?.focus({ preventScroll: true })
  }
  // While checking a prefix the total ring stays at the stored position.
  // It only becomes transfer progress once the peers agree on the offset.
  const staged =
    phase === 'preparing' || phase === 'queued' || phase === 'connecting'
      ? view?.staged
      : resume?.bytes
  const percent = staged
    ? Math.min(99, Math.floor((100 * staged) / message.size))
    : transferred
  const bytes =
    view && transferred !== undefined
      ? (view.direction === 'send' ? '已确认 ' : '已写入 ') +
        formatFileSize(view.bytes) +
        ' / ' +
        formatFileSize(message.size)
      : undefined
  return (
    <section
      ref={card}
      id={'share-' + message.id}
      data-message-id={message.id}
      data-phase={phase}
      data-interrupted={
        canCancel && (view?.delay || view?.recovery) ? '' : undefined
      }
      tabIndex={-1}
      aria-label={`文件传输，分享给 ${message.recipient}，${time}${order > 1 ? '，第 ' + order + ' 笔' : ''}`}
      aria-description={'接收方本场编号 ' + message.recipientAlias}
      className="share-card"
    >
      <div className="share-byline">
        <span>
          <MemberName name={message.sender} alias={message.senderAlias} />{' '}
          分享给{' '}
          <MemberName name={message.recipient} alias={message.recipientAlias} />
        </span>
        <time dateTime={new Date(message.timestamp).toISOString()}>{time}</time>
      </div>
      <div className="share-file">
        <div
          className="share-ring"
          role={percent === undefined ? undefined : 'progressbar'}
          aria-live="off"
          aria-label={percent === undefined ? undefined : '文件传输进度'}
          aria-valuenow={percent}
          aria-valuetext={
            staged
              ? percent + '%，已暂存 ' + formatFileSize(staged)
              : bytes && percent + '%，' + bytes
          }
          aria-valuemin={percent === undefined ? undefined : 0}
          aria-valuemax={percent === undefined ? undefined : 100}
        >
          <span className="share-check" aria-hidden="true">
            <ControlIcon name="check" />
          </span>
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
                  strokeLinecap={percent ? 'round' : 'butt'}
                />
              </svg>
              <span>
                {percent}
                <small>%</small>
              </span>
            </>
          ) : (
            phase !== 'completed' && (
              <ControlIcon
                name={
                  phase === 'invited'
                    ? 'download'
                    : phase === 'failed'
                      ? 'info'
                      : 'film'
                }
              />
            )
          )}
        </div>
        <div className="min-w-0">
          <p className="share-status" role="status">
            {status}
          </p>
          <p className="share-meta">
            <bdi title={message.content}>{message.content}</bdi>{' '}
            <span>· {formatFileSize(message.size)}</span>
          </p>
        </div>
      </div>
      {phase === 'failed' && (
        <div className="share-failure">
          {summary && <p>{summary}</p>}
          {interrupted && message.size <= MEMORY_TRANSFER_LIMIT && (
            <p>重新分享会从头传输。</p>
          )}
          {peer && (
            <button
              className="share-recover"
              onClickCapture={retainFocus}
              onClick={() => context.retry(peer)}
            >
              重新分享当前视频
            </button>
          )}
        </div>
      )}
      {(phase === 'invited' || resume) && (
        <div className="share-decision" onClickCapture={retainFocus}>
          {phase === 'invited' && view?.reason && (
            <p role="alert">{view.reason}</p>
          )}
          {checkpoint?.missing && !view?.reason && (
            <p role="alert">本机暂存已丢失，请从头接收。</p>
          )}
          {resume === undefined ? (
            <p className="share-hint">正在检查本机暂存…</p>
          ) : resume ? (
            <ResumeActions
              key={JSON.stringify([
                resume.id,
                resume.transferId,
                resume.bytes,
                phase,
              ])}
              record={resume}
              invitation={phase === 'invited' ? message.transferId : undefined}
            />
          ) : (
            <>
              {message.size > MEMORY_TRANSFER_LIMIT && (
                <StorageHint size={message.size} />
              )}
              {canChooseDestination(message.size) && (
                <button
                  className="mb-2 w-full"
                  onClick={() =>
                    actions.acceptTransfer(message.transferId, true)
                  }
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
                <button
                  onClick={() => actions.rejectTransfer(message.transferId)}
                >
                  拒绝
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {phase === 'preparing' && view?.reason && (
        <p className="share-hint">{view.reason}</p>
      )}
      {phase === 'queued' && view && !view.recovery && (
        <p className="share-hint">
          {view.direction === 'send' && <SendQueue revision={view.revision} />}
          有空位后自动开始。
        </p>
      )}
      {bytes && (
        <p className="share-hint tabular-nums" aria-live="off">
          {bytes}
        </p>
      )}
      {view && !!view.reused && (
        <p className="share-hint tabular-nums" aria-live="off">
          复用 {formatFileSize(view.reused)} · 本次新增{' '}
          {formatFileSize(view.bytes - view.reused)}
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
          {speed ? (
            <span aria-live="off">
              {speed < 1 ? '小于 1 B' : formatFileSize(speed)}
              /s · 余{' '}
              {formatDuration(Math.ceil((message.size - view.bytes) / speed))}
            </span>
          ) : null}
          <button
            onClickCapture={retainFocus}
            onClick={() => actions.cancelTransfer(message.transferId)}
          >
            取消传输
          </button>
        </div>
      )}
      {(phase === 'saved' || phase === 'discarded') && <p>{view?.reason}</p>}
      {fileError && <p>{fileError}</p>}
      {canOpen && context.openSameFile && (
        <button className="share-recover" onClick={context.openSameFile}>
          打开同一文件
        </button>
      )}
      {details && report ? (
        <TransferDetails
          hasTrace={!!view?.iceDetails}
          failed={phase === 'failed'}
          report={report}
          details={details}
        />
      ) : null}
    </section>
  )
})
