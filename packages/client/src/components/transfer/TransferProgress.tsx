import { useState } from 'react'
import type { TransferView } from '@/hooks/p2p/TransferSession'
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
    connecting: '正在建立直连',
    transferring: view.direction === 'send' ? '正在发送' : '正在接收',
    confirming: view.direction === 'send' ? '等待对方确认接收' : '正在确认接收',
    completed: '视频传输完成',
    rejected: '分享已被拒绝',
    cancelled: '分享已取消',
    failed: '传输失败',
  }[view.phase]
  const placement =
    'fixed right-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 md:right-5 md:bottom-5'
  if (collapsed && !terminal)
    return (
      <button
        className={
          placement +
          ' rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-lg'
        }
        onClick={() => setCollapsed(false)}
      >
        展开传输进度
      </button>
    )
  const percent =
    view.phase === 'completed'
      ? 100
      : Math.min(99, Math.floor((view.bytes / view.file.size) * 100))
  return (
    <section
      aria-label="文件传输"
      className={
        placement +
        ' left-3 rounded-xl border border-gray-200 bg-white p-4 text-gray-900 shadow-lg md:left-auto md:w-80'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-sm font-bold">
          {label}
        </p>
        <button
          className="rounded px-2 py-1 text-sm text-gray-600"
          onClick={terminal ? onDismiss : () => setCollapsed(true)}
        >
          {terminal ? '关闭' : '收起'}
        </button>
      </div>
      <p className="mt-1 truncate text-sm" title={view.file.name}>
        {view.file.name}
      </p>
      <p className="mt-1 text-xs text-gray-500">
        {view.direction === 'send' ? '接收方' : '发送方'} · {view.peer}
      </p>
      {(view.phase === 'transferring' ||
        view.phase === 'confirming' ||
        view.phase === 'completed') && (
        <>
          <progress
            aria-label="文件传输进度"
            value={percent}
            max={100}
            className="mt-3 h-2 w-full accent-indigo-600"
          />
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
      {!terminal && (
        <button
          onClick={onCancel}
          className="mt-3 rounded-lg border border-gray-200 px-3 py-2 text-sm"
        >
          取消传输
        </button>
      )}
    </section>
  )
}
