import React, { useMemo } from 'react'
import type { FileTransferProgress } from '@local-party/shared/src/types'
import { formatFileSize } from '@/utils/fileHelpers'
import {
  getStatusText,
  checkTransferError,
  shouldRenderTransfer,
  type TransferStep,
  type TransferStatus,
} from '@/utils/transferStepUtils'

export type { TransferStep, TransferStatus }

interface MobileTransferProgressProps {
  progress: FileTransferProgress | null
  isReceiving?: boolean
  statusText?: string
  onCancel?: () => void
  currentStep?: TransferStep
  stepStatus?: TransferStatus
  targetUser?: { username: string } | null
}

const MobileTransferProgress = React.memo(
  ({
    progress,
    isReceiving = false,
    statusText,
    onCancel,
    currentStep = 1,
    stepStatus = 'pending',
    targetUser,
  }: MobileTransferProgressProps) => {
    const isError = checkTransferError(stepStatus, statusText)
    const percentage = progress?.percentage ?? 0

    const { shouldRender, delay } = shouldRenderTransfer(
      !!statusText,
      progress,
      isError,
    )

    const [isVisible, setIsVisible] = React.useState(false)
    const [isMinimized, setIsMinimized] = React.useState(false)

    React.useEffect(() => {
      if (delay === 0) {
        queueMicrotask(() => setIsVisible(shouldRender))
        return
      }

      const timer = setTimeout(() => {
        setIsVisible(shouldRender)
      }, delay)

      return () => clearTimeout(timer)
    }, [shouldRender, delay])

    const displayText = useMemo(() => {
      if (!statusText) return ''
      if (targetUser && !isReceiving) {
        return statusText.replace('正在发送', `发给 ${targetUser.username}`)
      }
      return statusText
    }, [statusText, targetUser, isReceiving])

    const statusLabel = useMemo(
      () => getStatusText(isReceiving, currentStep, displayText),
      [isReceiving, currentStep, displayText],
    )

    const stepLabels = ['准备', '连接', '传输']

    if (!isVisible) return null

    if (isMinimized) {
      return (
        <div
          className="fixed bottom-20 left-4 z-40 md:hidden"
          onClick={() => setIsMinimized(false)}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg">
            {currentStep === 3 ? (
              <span className="text-xs font-bold">{percentage}%</span>
            ) : (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
            )}
          </div>
        </div>
      )
    }

    return (
      <div className="animate-fade-in fixed right-4 bottom-4 left-4 z-40 md:hidden">
        <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-xl">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className={`text-sm font-bold ${
                  isError ? 'text-red-600' : 'text-gray-700'
                }`}
              >
                {statusLabel}
              </span>
              {currentStep === 3 && !isError && (
                <span className="font-mono text-sm font-bold text-indigo-600">
                  {percentage}%
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setIsMinimized(true)}
                className="flex h-6 w-6 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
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
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </button>
              {onCancel && (
                <button
                  onClick={onCancel}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                >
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
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>

          <div className="mb-3 flex items-center justify-between px-1">
            {stepLabels.map((label, index) => {
              const step = index + 1
              const isActive = step === currentStep
              const isCompleted = step < currentStep
              const isErrorStep = isError && step === currentStep

              return (
                <div key={step} className="flex items-center">
                  <div className="flex flex-col items-center">
                    <div
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${
                        isErrorStep
                          ? 'bg-red-500 text-white'
                          : isCompleted
                            ? 'bg-green-500 text-white'
                            : isActive
                              ? 'bg-indigo-600 text-white'
                              : 'bg-gray-200 text-gray-400'
                      }`}
                    >
                      {isCompleted ? '✓' : isErrorStep ? '!' : step}
                    </div>
                    <span
                      className={`mt-1 text-[10px] font-medium ${
                        isActive ? 'text-gray-900' : 'text-gray-400'
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                  {step < 3 && (
                    <div className="mx-2 h-0.5 w-8 bg-gray-100">
                      <div
                        className={`h-full bg-green-500 transition-all duration-500 ${
                          step < currentStep ? 'w-full' : 'w-0'
                        }`}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="relative h-2 w-full overflow-hidden rounded-full bg-gray-100">
            {currentStep < 3 && !isError ? (
              <div className="absolute top-0 left-0 h-full w-1/3 animate-[shimmer_1s_infinite] rounded-full bg-indigo-200" />
            ) : (
              <div
                className={`absolute top-0 left-0 h-full rounded-full transition-all duration-300 ease-out ${
                  isError ? 'bg-red-500' : 'bg-indigo-500'
                }`}
                style={{ width: isError ? '100%' : `${percentage}%` }}
              />
            )}
          </div>

          {currentStep === 3 && progress && (
            <div className="mt-2 flex items-center justify-between text-xs text-gray-400">
              <span>
                {formatFileSize(progress.bytesTransferred)} /{' '}
                {formatFileSize(progress.totalBytes)}
              </span>
            </div>
          )}
        </div>
      </div>
    )
  },
)

MobileTransferProgress.displayName = 'MobileTransferProgress'

export { MobileTransferProgress }
