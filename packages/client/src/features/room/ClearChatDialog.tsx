import { Dialog } from '@/components/ui/Dialog'

export function ClearChatDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog title="确定要清空所有聊天记录吗？" onCancel={onClose}>
      <div className="flex gap-3">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="min-h-11 flex-1 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-11 flex-1 rounded-lg bg-red-700 text-white hover:bg-red-800"
        >
          清空
        </button>
      </div>
    </Dialog>
  )
}
