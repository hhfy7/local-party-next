import './share-card.css'
import { memo, useContext } from 'react'
import { useStore } from 'zustand'
import {
  formatDuration,
  isActiveShare,
  type ShareMessage,
} from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { formatFileSize } from '@/utils/fileHelpers'
import { MEMORY_TRANSFER_LIMIT } from './FileReceiver'
import { ShareContext } from './shareContext'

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
      s.currentUser.id !== s.hostId
    )
      return
    return s.users.find(
      user =>
        user.clientId === message.recipientClientId &&
        user.id !== s.hostId &&
        (user.fileHash !== s.media.file?.fileHash ||
          user.fileSize !== message.size),
    )?.id
  })
  const phase =
    isActiveShare(message) && view ? view.phase : message.state.status
  const label = {
    offered: '等待回应',
    invited: '收到视频分享',
    waiting: '等待对方接受',
    accepted: '已接受分享',
    preparing: '正在准备接收',
    queued: '等待发送槽位',
    connecting: '正在建立直连',
    transferring: view?.direction === 'send' ? '正在发送' : '正在接收',
    confirming: '正在校验文件',
    settling: '正在确认结果',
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
  const reason =
    message.state.status === 'failed' ? message.state.reason : view?.reason
  const canCancel =
    view &&
    isActiveShare(message) &&
    ![
      'invited',
      'settling',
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
      aria-label="文件传输"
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
          <p className="share-name" title={message.content}>
            {message.content}
          </p>
          <div className="share-meta">
            <span>{formatFileSize(message.size)}</span>
            <span aria-hidden="true">·</span>
            <span role="status">{label}</span>
          </div>
        </div>
      </div>
      {phase === 'invited' && (
        <div className="share-decision">
          {message.size > MEMORY_TRANSFER_LIMIT && (
            <p className="text-muted text-xs">
              接收此视频需要足够的浏览器临时存储空间。
            </p>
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
      {canCancel && (
        <div className="share-actions">
          {measured && view.bytesPerSecond ? (
            <span
              title={
                formatFileSize(view.bytes) +
                ' / ' +
                formatFileSize(message.size)
              }
            >
              {formatFileSize(view.bytesPerSecond)}/s · 余{' '}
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
      {phase === 'failed' && (
        <div className="share-failure">
          {reason && <p>{reason}</p>}
          {peer && (
            <button onClick={() => context.retry(peer)}>
              重新分享当前视频
            </button>
          )}
        </div>
      )}
    </section>
  )
})
