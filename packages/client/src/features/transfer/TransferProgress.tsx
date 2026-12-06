import { useState } from 'react'
import type { TransferView } from '@/features/transfer/TransferSession'
import { formatDuration } from '@local-party/shared'
import { formatFileSize } from '@/utils/fileHelpers'

export function TransferProgress({
  view,
  onCancel,
  onDismiss,
  onRetry,
}: {
  view: TransferView
  onCancel: () => void
  onRetry?: () => void
  onDismiss: () => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const terminal = ['completed', 'rejected', 'cancelled', 'failed'].includes(
    view.phase,
  )
  const label = {
    invited: '收到视频分享',
    waiting: '等待对方接受',
    preparing: '正在准备接收',
    queued: '等待发送槽位',
    connecting: '正在建立直连',
    transferring: view.direction === 'send' ? '正在发送' : '正在接收',
    confirming: view.direction === 'send' ? '等待对方确认接收' : '正在确认接收',
    settling: '正在确认结果',
    completed: '视频传输完成',
    rejected: '分享已被拒绝',
    cancelled: '分享已取消',
    failed: '传输失败',
  }[view.phase]
  const placement = 'relative mx-2 my-1 shrink-0 md:m-0 md:w-80'
  const percent =
    view.phase === 'completed'
      ? 100
      : Math.min(99, Math.floor((view.bytes / view.file.size) * 100))
  if (collapsed && !terminal)
    return (
      <button
        className={
          placement +
          ' bg-accent text-on-accent rounded-xl px-4 py-3 text-sm font-semibold shadow-lg'
        }
        onClick={() => setCollapsed(false)}
      >
        展开传输进度{' '}
        <span className="text-xs font-normal">
          · {label}
          {view.bytes > 0 && ` · ${percent}%`}
        </span>
      </button>
    )
  return (
    <section
      aria-label="文件传输"
      data-phase={view.phase}
      className={
        placement +
        ' room-transfer border-line bg-panel text-body rounded-xl border px-3 py-2 shadow-sm md:p-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-sm font-bold">
          {label}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {!terminal && view.phase !== 'settling' && (
            <button
              onClick={onCancel}
              className="text-body hover:bg-raised rounded px-2 py-1 text-sm font-medium"
            >
              取消传输
            </button>
          )}
          <button
            className="text-muted rounded px-2 py-1 text-sm"
            onClick={terminal ? onDismiss : () => setCollapsed(true)}
          >
            {terminal ? '关闭' : '收起'}
          </button>
        </div>
      </div>
      <p
        className="transfer-details mt-1 truncate text-sm"
        title={view.file.name}
      >
        {view.file.name}
      </p>
      <p className="transfer-details text-muted mt-1 text-xs">
        {view.direction === 'send' ? '接收方' : '发送方'} · {view.peer}
      </p>
      {(view.phase === 'transferring' ||
        view.phase === 'confirming' ||
        (view.phase === 'settling' && view.bytes > 0) ||
        view.phase === 'completed') && (
        <>
          <div
            role="progressbar"
            aria-label="文件传输进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="bg-raised mt-3 h-2 overflow-hidden rounded-full"
          >
            <div
              className="bg-accent h-full origin-left rounded-full transition-transform duration-150 ease-linear"
              style={{ transform: `scaleX(${percent / 100})` }}
            />
          </div>
          <p className="text-muted text-xs">
            {formatFileSize(view.bytes)} / {formatFileSize(view.file.size)} ·{' '}
            {percent}%
          </p>
          {view.phase === 'transferring' && !!view.bytesPerSecond && (
            <p className="text-muted mt-2 text-xs tabular-nums">
              {formatFileSize(view.bytesPerSecond)}/s · 约{' '}
              {formatDuration(
                Math.ceil((view.file.size - view.bytes) / view.bytesPerSecond),
              )}{' '}
              剩余
            </p>
          )}
        </>
      )}
      {view.reason && <p className="text-danger mt-2 text-sm">{view.reason}</p>}
      {view.phase === 'failed' && view.direction === 'send' && onRetry && (
        <button
          onClick={onRetry}
          className="bg-accent text-on-accent mt-3 rounded-lg px-3 py-2 text-sm"
        >
          重新分享当前视频
        </button>
      )}
    </section>
  )
}
