import type { User } from '@local-party/shared'
import { Dialog } from '@/components/ui/Dialog'

export function KickConfirmModal({
  user,
  onConfirm,
  onCancel,
  pending,
  disabled,
}: {
  user: User
  onConfirm: () => void
  onCancel: () => void
  pending: boolean
  disabled: boolean
}) {
  return (
    <Dialog
      sheet
      title="移除成员"
      onCancel={() => {
        if (!pending) onCancel()
      }}
    >
      <p className="text-body text-sm wrap-anywhere">
        确定要将 <strong>{user.username}</strong> 移出房间吗？
      </p>
      <p className="text-muted mt-2 text-sm">
        对方将立即离开，当前浏览器在本房间关闭前不能重新加入。相同昵称或 IP
        的新成员需等待 5 分钟。
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          autoFocus
          disabled={pending}
          onClick={onCancel}
          className="bg-raised text-body hover:bg-line min-h-11 rounded-xl disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          disabled={pending || disabled}
          onClick={onConfirm}
          className="min-h-11 rounded-xl bg-red-700 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          {pending ? '移除中…' : '确认移除'}
        </button>
      </div>
    </Dialog>
  )
}
