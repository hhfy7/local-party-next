import type { TransferFileInfo } from '@local-party/shared'
import { formatFileSize } from '@/utils/fileHelpers'
import { Dialog } from '@/components/ui/Dialog'
import { MEMORY_TRANSFER_LIMIT } from './FileReceiver'

export function TransferConfirmModal({
  file,
  peer,
  onConfirm,
  onCancel,
}: {
  file: TransferFileInfo
  peer: string
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog title="收到视频分享" onCancel={onCancel} sheet>
      <p className="text-sm text-gray-600">
        {peer} 想把这个视频发给你。接收期间请保留页面。
      </p>
      <p className="mt-2 text-xs text-gray-600">
        {file.size > MEMORY_TRANSFER_LIMIT
          ? '大型视频需要浏览器私有临时存储和足够可用空间。'
          : '视频临时存于本页，关闭前可保存到设备。'}
      </p>
      <div className="my-4 rounded-xl bg-gray-50 p-3">
        <p className="font-medium break-all">{file.name}</p>
        <p className="mt-1 text-sm text-gray-500">
          {formatFileSize(file.size)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          className="min-h-11 rounded-xl border border-gray-200 px-4 text-sm font-semibold"
        >
          拒绝
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-11 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white"
        >
          接受
        </button>
      </div>
    </Dialog>
  )
}
