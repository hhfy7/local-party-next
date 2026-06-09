import { FileTransferMetadata } from '@local-party/shared/src/types'
import { formatFileSize } from '@/utils/fileHelpers'

interface MobileShareDialogProps {
  isOpen: boolean
  fileMeta: Partial<FileTransferMetadata>
  recipientCount: number
  onConfirm: () => void
  onCancel: () => void
}

export const MobileShareDialog = ({
  isOpen,
  fileMeta,
  recipientCount,
  onConfirm,
  onCancel,
}: MobileShareDialogProps) => {
  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm md:hidden"
      onClick={onCancel}
    >
      <div
        className="animate-slide-up absolute right-0 bottom-0 left-0"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex justify-center pb-2">
          <div className="h-1 w-12 rounded-full bg-gray-300"></div>
        </div>

        <div className="rounded-t-3xl bg-white p-6 shadow-2xl">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-emerald-100 to-emerald-50">
              <svg
                className="h-10 w-10 text-emerald-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                />
              </svg>
            </div>
            <h3 className="mb-2 text-xl font-bold text-gray-900">
              确认分享视频
            </h3>
            <p className="text-base text-gray-600">
              您即将发起视频分享，房间内的{' '}
              <span className="font-bold text-emerald-600">
                {recipientCount}
              </span>{' '}
              位成员将收到邀请
            </p>
          </div>

          <div className="mb-6 rounded-2xl bg-emerald-50/80 p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm text-gray-500">文件名</span>
              <span className="max-w-[60%] truncate font-mono text-sm font-medium text-gray-900">
                {fileMeta.fileName}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-gray-500">文件大小</span>
              <span className="text-sm font-bold text-emerald-600">
                {formatFileSize(fileMeta.fileSize || 0)}
              </span>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onCancel}
              className="flex-1 rounded-2xl border-2 border-gray-200 bg-white py-4 text-base font-bold text-gray-700 transition-all active:scale-95 active:bg-gray-50"
            >
              取消
            </button>
            <button
              onClick={onConfirm}
              className="flex-1 rounded-2xl bg-emerald-600 py-4 text-base font-bold text-white shadow-lg shadow-emerald-200 transition-all active:scale-95 active:bg-emerald-700"
            >
              确认分享
            </button>
          </div>

          <p className="mt-5 text-center text-xs text-gray-400">
            视频将通过 P2P 直接传输，不会经过服务器
          </p>
        </div>

        <div className="h-[env(safe-area-inset-bottom)] bg-white"></div>
      </div>
    </div>
  )
}
