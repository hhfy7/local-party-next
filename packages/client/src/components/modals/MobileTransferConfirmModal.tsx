import { User, FileTransferMetadata } from '@local-party/shared/src/types'
import { formatFileSize } from '@/utils/fileHelpers'

interface MobileTransferConfirmModalProps {
  isOpen: boolean
  fromUser: User
  fileMeta: FileTransferMetadata
  onAccept: () => void
  onReject: () => void
}

export const MobileTransferConfirmModal = ({
  isOpen,
  fromUser,
  fileMeta,
  onAccept,
  onReject,
}: MobileTransferConfirmModalProps) => {
  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm md:hidden"
      onClick={onReject}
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
            <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-indigo-100 to-indigo-50">
              <svg
                className="h-10 w-10 text-indigo-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"
                />
              </svg>
            </div>
            <h3 className="mb-2 text-xl font-bold text-gray-900">
              收到视频分享
            </h3>
            <p className="text-base text-gray-600">
              <span className="font-bold text-indigo-600">
                {fromUser.username}
              </span>{' '}
              想要分享视频给你
            </p>
          </div>

          <div className="mb-6 rounded-2xl bg-indigo-50/80 p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm text-gray-500">文件名</span>
              <span className="max-w-[60%] truncate font-mono text-sm font-medium text-gray-900">
                {fileMeta.fileName}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-gray-500">文件大小</span>
              <span className="text-sm font-bold text-indigo-600">
                {formatFileSize(fileMeta.fileSize)}
              </span>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={onReject}
              className="flex-1 rounded-2xl border-2 border-gray-200 bg-white py-4 text-base font-bold text-gray-700 transition-all active:scale-95 active:bg-gray-50"
            >
              拒绝
            </button>
            <button
              onClick={onAccept}
              className="flex-1 rounded-2xl bg-indigo-600 py-4 text-base font-bold text-white shadow-lg shadow-indigo-200 transition-all active:scale-95 active:bg-indigo-700"
            >
              接受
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
