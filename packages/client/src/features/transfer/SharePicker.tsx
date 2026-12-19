import './share-card.css'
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
import { ControlIcon } from '@/components/icons/ControlIcon'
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
  const [selected, setSelected] = useState<string[]>([])
  const targets = users
    .filter(u => selected.includes(u.id) && !matched(u) && !busy(u))
    .map(u => u.id)
  return (
    <Dialog sheet title="分享影片" onCancel={onCancel}>
      <div className="share-picker">
        <div className="share-picker-file">
          <ControlIcon name="film" />
          <div>
            <p className="font-semibold">
              <bdi>{file.fileName}</bdi>
            </p>
            <p className="text-muted text-xs">
              {formatFileSize(file.fileSize)} · 文件校验完成
            </p>
          </div>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">
            每次选择 1–{MAX_SHARE_RECIPIENTS} 位接收成员
          </legend>
          <div className="grid gap-1.5">
            {!users.length && (
              <p className="text-muted text-sm" role="status">
                暂无可邀请的成员
              </p>
            )}
            {users.map(user => {
              const checked = targets.includes(user.id)
              return (
                <label className="share-member" key={user.clientId}>
                  <span className="member-avatar" aria-hidden="true">
                    {[...user.username][0]}
                  </span>
                  <bdi className="min-w-0 flex-1 text-sm font-semibold">
                    {user.username}
                  </bdi>
                  {busy(user) ? (
                    <StatusBadge>已有邀请</StatusBadge>
                  ) : matched(user) ? (
                    <StatusBadge tone="ready">已匹配</StatusBadge>
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={`邀请 ${user.username}`}
                      checked={checked}
                      disabled={
                        !checked && targets.length >= MAX_SHARE_RECIPIENTS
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
              )
            })}
          </div>
        </fieldset>
        <p className="text-muted mt-3 text-xs leading-relaxed">
          成员各自确认后开始直传，最多同时发送给 {MAX_PARALLEL_TRANSFERS}{' '}
          人。影片不经过服务器。
        </p>
      </div>
      <div className="share-picker-actions">
        <Button onClick={onCancel}>取消</Button>
        <Button
          variant="primary"
          aria-live="polite"
          disabled={!targets.length}
          onClick={() => onShare(targets)}
        >
          <span>邀请 {targets.length} 位成员</span>{' '}
          {targets.length > 0 && (
            <span className="text-xs font-normal">
              预计发送总量{' '}
              <strong>{formatFileSize(file.fileSize * targets.length)}</strong>
            </span>
          )}
        </Button>
      </div>
    </Dialog>
  )
}
