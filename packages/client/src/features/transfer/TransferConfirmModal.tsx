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
      <p className="text-muted text-sm">
        {peer} 想把这个视频发给你。接收期间请保留页面。
      </p>
      <p className="text-muted mt-2 text-xs">
        {file.size > MEMORY_TRANSFER_LIMIT
          ? '大型视频需要浏览器私有临时存储和足够可用空间。'
          : '视频临时存于本页，关闭前可保存到设备。'}
      </p>
      <div className="bg-page my-4 rounded-xl p-3">
        <p className="font-medium break-all">{file.name}</p>
        <p className="text-muted mt-1 text-sm">{formatFileSize(file.size)}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          className="border-line min-h-11 rounded-xl border px-4 text-sm font-semibold"
        >
          拒绝
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="bg-accent text-on-accent min-h-11 rounded-xl px-4 text-sm font-semibold"
        >
          接受
        </button>
      </div>
    </Dialog>
  )
}
