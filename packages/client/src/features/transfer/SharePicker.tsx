import { useState } from 'react'
import {
  MAX_PARALLEL_TRANSFERS,
  MAX_SHARE_RECIPIENTS,
  activeShareFor,
  isMatched,
  type FileIdentity,
  type User,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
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
  const media = useAppStore(s => s.media)
  const matched = (u: User) => isMatched(u, media)
  const messages = useAppStore(s => s.messages)
  const busy = (user: User) => !!activeShareFor(messages, user.clientId)
  const [selected, setSelected] = useState<string[]>(() =>
    users.length === 1 ? users.map(user => user.id) : [],
  )
  const targets = users
    .filter(u => selected.includes(u.id) && !matched(u) && !busy(u))
    .map(u => u.id)
  return (
    <Dialog nearby title="分享影片" onCancel={onCancel}>
      <p className="font-semibold break-all">{file.fileName}</p>
      <p className="text-muted mt-1 text-xs">
        {formatFileSize(file.fileSize)} · 文件校验完成
      </p>
      <div className="mt-5 mb-2 flex items-center justify-between text-sm">
        <span className="font-semibold">
          每次选择 1–{MAX_SHARE_RECIPIENTS} 位接收成员
        </span>
      </div>
      <div className="grid gap-2">
        {users.map(user => (
          <label className="share-member" key={user.clientId}>
            <span className="member-avatar">{user.username.slice(0, 1)}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
              {user.username}
            </span>
            {busy(user) ? (
              <StatusBadge tone="ready">已有邀请</StatusBadge>
            ) : matched(user) ? (
              <StatusBadge tone="ready">已匹配</StatusBadge>
            ) : (
              <input
                type="checkbox"
                aria-label={`邀请 ${user.username}`}
                checked={targets.includes(user.id)}
                disabled={
                  !targets.includes(user.id) &&
                  targets.length >= MAX_SHARE_RECIPIENTS
                }
                onChange={e =>
                  setSelected(
                    e.target.checked
                      ? [...targets, user.id]
                      : targets.filter(id => id !== user.id),
                  )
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
        className="mt-4 w-full flex-wrap tabular-nums"
        aria-live="polite"
        disabled={!targets.length}
        onClick={() => onShare(targets)}
      >
        <span>邀请 {targets.length} 位成员</span>{' '}
        {targets.length > 0 && (
          <span className="text-xs font-normal whitespace-nowrap">
            预计发送总量{' '}
            <strong>{formatFileSize(file.fileSize * targets.length)}</strong>
          </span>
        )}
      </Button>
    </Dialog>
  )
}
