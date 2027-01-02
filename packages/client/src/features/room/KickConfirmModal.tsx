import { useAppStore } from '@/stores/useAppStore'
import { MemberName } from '@/components/ui/MemberName'
import type { User } from '@local-party/shared'
import { Button } from '@/components/ui/CinemaUI'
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
  const limits = useAppStore(s => s.removalLimits)
  const ip = limits?.ipMinutes
  const name = limits?.nameMinutes
  return (
    <Dialog
      sheet
      title="移除成员"
      onCancel={() => {
        if (!pending) onCancel()
      }}
    >
      <p className="text-body text-sm wrap-anywhere">
        确定要将{' '}
        <strong>
          <MemberName name={user.username} alias={user.alias} />
        </strong>{' '}
        移出房间吗？
      </p>
      <p className="text-muted mt-2 text-sm">
        对方将立即离开，当前浏览器在本房间关闭前不能重新加入。
        {ip && ip === name ? (
          `相同昵称或 IP 的新成员需等待 ${ip} 分钟。`
        ) : (
          <>
            {ip ? `相同 IP 的新成员需等待 ${ip} 分钟。` : null}
            {name ? `相同昵称的新成员需等待 ${name} 分钟。` : null}
          </>
        )}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button type="button" autoFocus disabled={pending} onClick={onCancel}>
          取消
        </Button>
        <Button
          type="button"
          disabled={pending || disabled}
          onClick={onConfirm}
          variant="danger"
        >
          {pending ? '移除中…' : '确认移除'}
        </Button>
      </div>
    </Dialog>
  )
}
