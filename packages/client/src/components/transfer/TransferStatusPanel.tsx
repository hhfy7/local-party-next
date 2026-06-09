import React, { useMemo } from 'react'
import type { useP2PManager } from '@/hooks/useP2PManager'
import {
  checkTransferError,
  shouldRenderTransfer,
  getStatusText,
} from '@/utils/transferStepUtils'
import { VISIBILITY_TRANSITION_DELAY } from '@/utils/timingConstants'

interface TransferStatusPanelProps {
  p2p: ReturnType<typeof useP2PManager>
}

export const TransferStatusPanel = ({ p2p }: TransferStatusPanelProps) => {
  const { progress, isReceiving, transferQueue, currentTargetUser } = p2p.data
  const { statusText, p2pStep, p2pStepStatus } = p2p.ui

  const isError = checkTransferError(p2pStepStatus, statusText)
  const percentage = progress?.percentage ?? 0

  const { shouldRender } = shouldRenderTransfer(!!statusText, progress, isError)

  const [isVisible, setIsVisible] = React.useState(false)

  React.useEffect(() => {
    if (shouldRender) {
      setIsVisible(true)
    } else {
      const timer = setTimeout(
        () => setIsVisible(false),
        VISIBILITY_TRANSITION_DELAY,
      )
      return () => clearTimeout(timer)
    }
  }, [shouldRender])

  const displayText = useMemo(
    () => getStatusText(isReceiving, p2pStep, statusText),
    [isReceiving, p2pStep, statusText],
  )

  if (!isVisible && !shouldRender) return null

  return (
    <div className="animate-in slide-in-from-top-2 flex flex-col border-b border-gray-100 bg-gray-50/80 px-4 py-3 backdrop-blur-sm transition-all duration-300">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div
            data-testid="status-indicator"
            className={`h-2 w-2 rounded-full ${isError ? 'bg-red-500' : 'animate-pulse bg-indigo-500'}`}
          />
          <span className="text-xs font-bold text-gray-700">
            {isReceiving ? '接收文件' : '发送文件'}
          </span>
        </div>
        <span
          className={`font-mono text-xs font-bold ${isError ? 'text-red-500' : 'text-indigo-600'}`}
        >
          {isError ? 'Error' : `${percentage}%`}
        </span>
      </div>

      <div className="relative mb-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-200">
        {p2pStep < 3 && !isError ? (
          <div
            data-testid="shimmer-animation"
            className="absolute top-0 left-0 h-full w-1/3 animate-[shimmer_1s_infinite] rounded-full bg-indigo-300"
          />
        ) : (
          <div
            data-testid="progress-bar"
            className={`absolute top-0 left-0 h-full rounded-full transition-all duration-300 ease-out ${
              isError ? 'bg-red-500' : 'bg-indigo-500'
            }`}
            style={{ width: `${percentage}%` }}
          />
        )}
      </div>

      <div className="flex items-center justify-between text-[10px] text-gray-500">
        <span className="max-w-[180px] truncate" title={displayText}>
          {currentTargetUser && !isReceiving
            ? displayText.replace(
                '正在发送',
                `发送给 ${currentTargetUser.username}`,
              )
            : displayText}
        </span>
      </div>

      {/* 待发送队列显示 */}
      {transferQueue && transferQueue.length > 0 && (
        <div className="mt-2 flex items-center gap-1 text-[10px] text-gray-400">
          <svg
            className="h-3 w-3"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <span>待发送：{transferQueue.map(u => u.username).join('、')}</span>
        </div>
      )}

      {!isError && percentage < 100 && (
        <button
          onClick={p2p.actions.cancelTransfer}
          className="mt-2 w-full rounded-lg border border-gray-200 bg-white py-1 text-xs font-medium text-gray-600 transition-colors hover:border-red-100 hover:bg-red-50 hover:text-red-600"
        >
          取消传输
        </button>
      )}
    </div>
  )
}
