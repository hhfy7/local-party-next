import { useAppStore } from '@/stores/useAppStore'
import { isActiveShare } from '@local-party/shared'
import { Dialog } from '@/components/ui/Dialog'

export function ClearChatDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void
  onConfirm: () => void
}) {
  const active = useAppStore(s => s.messages.some(isActiveShare))
  return (
    <Dialog title="清空聊天记录？" onCancel={onClose}>
      {active && (
        <p className="text-muted mb-3 text-sm">进行中的分享会保留。</p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="bg-raised text-body hover:bg-line min-h-11 flex-1 rounded-lg"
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
