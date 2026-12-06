import { useState } from 'react'
import {
  MAX_PARALLEL_TRANSFERS,
  type FileIdentity,
  type User,
} from '@local-party/shared'
import { Dialog } from '@/components/ui/Dialog'
import { Button, StatusBadge } from '@/components/ui/CinemaUI'
import { formatFileSize } from '@/utils/fileHelpers'

export function SharePicker({
  users,
  file,
  onShare,
  onCancel,
}: {
  users: User[]
  file: FileIdentity
  onShare: (targets: string[]) => void
  onCancel: () => void
}) {
  const matched = (u: User) =>
    u.fileHash === file.fileHash && u.fileSize === file.fileSize
  const eligible = users.filter(u => !matched(u))
  const [selected, setSelected] = useState(
    () => new Set(eligible.map(u => u.id)),
  )
  const targets = eligible.filter(u => selected.has(u.id)).map(u => u.id)
  return (
    <Dialog title="分享影片" onCancel={onCancel} sheet>
      <p className="cinema-eyebrow mb-2">DIRECT SHARE · 原始画质</p>
      <p className="font-semibold break-all">{file.fileName}</p>
      <p className="text-muted mt-1 text-xs">
        {formatFileSize(file.fileSize)} · 完整身份已验证
      </p>
      <div className="share-connection" aria-hidden="true">
        <span>我</span>
        <i />
        <span>{targets.length}</span>
      </div>
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="font-semibold">请选择接收成员</span>
        <button
          className="text-accent text-xs font-semibold"
          onClick={() =>
            setSelected(
              new Set(
                targets.length === eligible.length
                  ? []
                  : eligible.map(u => u.id),
              ),
            )
          }
        >
          {targets.length === eligible.length ? '取消全选' : '选择全部'}
        </button>
      </div>
      <div className="grid gap-2">
        {users.map(user => (
          <label className="share-member" key={user.clientId}>
            <span className="member-avatar">{user.username.slice(0, 1)}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
              {user.username}
            </span>
            {matched(user) ? (
              <StatusBadge tone="ready">已匹配</StatusBadge>
            ) : (
              <input
                type="checkbox"
                aria-label={`邀请 ${user.username}`}
                checked={selected.has(user.id)}
                onChange={e =>
                  setSelected(before => {
                    const next = new Set(before)
                    if (e.target.checked) next.add(user.id)
                    else next.delete(user.id)
                    return next
                  })
                }
              />
            )}
          </label>
        ))}
      </div>
      <p className="text-muted mt-4 text-xs leading-relaxed">
        接收者分别确认，最多同时建立 {MAX_PARALLEL_TRANSFERS}{' '}
        条发送连接。影片通过设备间直连传输，不经过服务器。
      </p>
      <Button
        variant="primary"
        className="mt-4 w-full"
        disabled={!targets.length}
        onClick={() => onShare(targets)}
      >
        邀请 {targets.length} 位成员
      </Button>
    </Dialog>
  )
}
