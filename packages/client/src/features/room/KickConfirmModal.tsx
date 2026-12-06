import type { User } from '@local-party/shared'
import { Dialog } from '@/components/ui/Dialog'

export function KickConfirmModal({
  user,
  onConfirm,
  onCancel,
  pending,
}: {
  user: User
  onConfirm: () => void
  onCancel: () => void
  pending: boolean
}) {
  return (
    <Dialog
      title="移除成员"
      onCancel={() => {
        if (!pending) onCancel()
      }}
    >
      <p className="text-sm text-gray-700">
        确定要将 <strong>{user.username}</strong> 移出房间吗？
      </p>
      <p className="mt-2 text-sm text-gray-600">
        对方将立即离开，当前浏览器在本房间关闭前不能重新加入。相同昵称或 IP
        的新成员需等待 5 分钟。
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          autoFocus
          disabled={pending}
          onClick={onCancel}
          className="min-h-11 rounded-xl bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={onConfirm}
          className="min-h-11 rounded-xl bg-red-700 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          {pending ? '移除中…' : '确认移除'}
        </button>
      </div>
    </Dialog>
  )
}
