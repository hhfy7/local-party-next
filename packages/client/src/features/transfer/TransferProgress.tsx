import { useState } from 'react'
import type { TransferView } from '@/features/transfer/TransferSession'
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
    connecting: '正在建立直连',
    transferring: view.direction === 'send' ? '正在发送' : '正在接收',
    confirming: view.direction === 'send' ? '等待对方确认接收' : '正在确认接收',
    settling: '正在确认结果',
    completed: '视频传输完成',
    rejected: '分享已被拒绝',
    cancelled: '分享已取消',
    failed: '传输失败',
  }[view.phase]
  const placement =
    'relative z-30 mx-2 my-1 shrink-0 md:absolute md:top-4 md:left-4 md:m-0 md:w-80'
  const percent =
    view.phase === 'completed'
      ? 100
      : Math.min(99, Math.floor((view.bytes / view.file.size) * 100))
  if (collapsed && !terminal)
    return (
      <button
        className={
          placement +
          ' rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg'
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
      className={
        placement +
        ' room-transfer rounded-xl border border-gray-200 bg-white px-3 py-2 text-gray-900 shadow-sm md:p-4'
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
              className="rounded px-2 py-1 text-sm font-medium text-gray-700 hover:bg-gray-100"
            >
              取消传输
            </button>
          )}
          <button
            className="rounded px-2 py-1 text-sm text-gray-600"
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
      <p className="transfer-details mt-1 text-xs text-gray-500">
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
            className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100"
          >
            <div
              className="h-full origin-left rounded-full bg-indigo-600 transition-transform duration-150 ease-linear"
              style={{ transform: `scaleX(${percent / 100})` }}
            />
          </div>
          <p className="text-xs text-gray-600">
            {formatFileSize(view.bytes)} / {formatFileSize(view.file.size)} ·{' '}
            {percent}%
          </p>
        </>
      )}
      {view.reason && (
        <p className="mt-2 text-sm text-red-700">{view.reason}</p>
      )}
      {view.phase === 'failed' && view.direction === 'send' && onRetry && (
        <button
          onClick={onRetry}
          className="mt-3 rounded-lg bg-gray-900 px-3 py-2 text-sm text-white"
        >
          重新分享当前视频
        </button>
      )}
    </section>
  )
}
