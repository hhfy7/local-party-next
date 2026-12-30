import { MemberName } from '@/components/ui/MemberName'
import './share-card.css'
import { useEffect, useState, type ReactElement } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  MAX_PARALLEL_TRANSFERS,
  MAX_SHARE_RECIPIENTS,
  type FileIdentity,
  type User,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Dialog } from '@/components/ui/Dialog'
import { Button, StatusBadge } from '@/components/ui/CinemaUI'
import { formatFileSize } from '@/utils/fileHelpers'
import { sameRecipient, shareEligibility } from './shareEligibility'

const controls = {
  unavailable: null,
  busy: <StatusBadge>已有邀请</StatusBadge>,
  matched: <StatusBadge tone="ready">已匹配</StatusBadge>,
  eligible: 'checkbox',
} satisfies Record<
  ReturnType<typeof shareEligibility>,
  ReactElement | 'checkbox' | null
>

export function SharePicker({
  file,
  onShare,
  onCancel,
}: {
  file: FileIdentity
  onShare: (targets: string[]) => void
  onCancel: () => void
}) {
  const room = useAppStore(
    useShallow(({ users, hostId, media, messages }) => ({
      users,
      hostId,
      media,
      messages,
    })),
  )
  const members = room.users
    .map(user => ({ user, control: controls[shareEligibility(user, room)] }))
    .filter(member => member.control !== null)
  const [selected, setSelected] = useState<User[]>([])
  // React may batch losing and regaining eligibility into a single render.
  // Remove a choice as soon as the room revokes it, even briefly.
  useEffect(
    () =>
      useAppStore.subscribe(state => {
        setSelected(previous => {
          const next = previous.filter(peer =>
            state.users.some(
              user =>
                sameRecipient(user, peer) &&
                shareEligibility(user, state) === 'eligible',
            ),
          )
          return next.length === previous.length ? previous : next
        })
      }),
    [],
  )
  const targets = selected.map(user => user.id)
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
            {!members.length && (
              <p className="text-muted text-sm" role="status">
                暂无可邀请的成员
              </p>
            )}
            {members.map(({ user, control }) => {
              const checked = targets.includes(user.id)
              return (
                <label className="share-member" key={user.clientId}>
                  <span className="member-avatar" aria-hidden="true">
                    {[...user.username][0]}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold">
                    <MemberName name={user.username} alias={user.alias} />
                  </span>
                  {control === 'checkbox' ? (
                    <input
                      type="checkbox"
                      aria-label={`邀请 ${user.username}`}
                      aria-description={'本场编号 ' + user.alias}
                      checked={checked}
                      disabled={
                        !checked && targets.length >= MAX_SHARE_RECIPIENTS
                      }
                      onChange={e =>
                        setSelected(
                          e.target.checked
                            ? [...selected, user]
                            : selected.filter(peer => peer.id !== user.id),
                        )
                      }
                    />
                  ) : (
                    control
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
