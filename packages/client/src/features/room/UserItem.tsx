import { useRef, useState, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import type { User } from '@local-party/shared'
import { memberPlayback } from './memberPlayback'
import { useAppStore } from '@/stores/useAppStore'
import { NameEditor } from './NameEditor'

const display = {
  choosing: { color: 'bg-disabled', text: '正在选片' },
  waitingForSelection: { color: 'bg-disabled', text: '等待房主选片' },
  unmatched: { color: 'bg-disabled', text: '需要同一文件' },
  unknown: { color: 'bg-disabled', text: '状态待确认' },
  offline: { color: 'bg-attention', text: '连接中断' },
  failed: { color: 'bg-attention', text: '加载异常' },
  blocked: { color: 'bg-attention', text: '等待手动播放' },
  unsupportedRate: { color: 'bg-attention', text: '不支持当前倍速' },
  firstPlay: { color: 'bg-attention', text: '等待首播' },
  loading: { color: 'bg-attention', text: '加载中' },
  playing: { color: 'bg-ready', text: '播放中' },
  buffering: { color: 'bg-attention', text: '缓冲等待' },
  ended: { color: 'bg-ready', text: '已结束' },
  selected: { color: 'bg-ready', text: '已选片' },
  roomPaused: { color: 'bg-ready', text: '房间已暂停' },
  paused: { color: 'bg-attention', text: '临时暂停' },
  waitingForHost: { color: 'bg-ready', text: '等待房主' },
  following: { color: 'bg-ready', text: '跟随房主' },
  ready: { color: 'bg-ready', text: '可播放' },
}

interface Props {
  children: ReactNode
  onInteract: () => void
  attention: boolean
  user: User
  isHost: boolean
  isMe: boolean
}

export function UserItem({
  children,
  attention,
  user,
  isHost,
  isMe,
  onInteract,
}: Props) {
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const status = useAppStore(s => memberPlayback(user, s))
  const { text: info, color } = display[status]
  return (
    <article
      data-attention={attention}
      tabIndex={-1}
      aria-label={user.username}
      className="member-card flex min-w-0 flex-wrap items-center gap-x-2 rounded-xl p-2 md:shrink-0"
      title={info}
    >
      <span className={`member-avatar ${color}`} aria-hidden="true">
        {user.username.slice(0, 1)}
      </span>
      {isMe && editing ? (
        <NameEditor
          nickname={user.username}
          close={() => {
            setEditing(false)
            requestAnimationFrame(() =>
              opener.current?.focus({ preventScroll: true }),
            )
          }}
        />
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {isMe ? (
              <button
                type="button"
                ref={opener}
                aria-label="修改昵称"
                title="修改昵称"
                className="text-body hover:text-accent relative flex min-w-0 items-center gap-1.5 text-sm font-semibold after:absolute after:inset-x-0 after:-inset-y-3"
                onClick={() => {
                  onInteract()
                  setEditing(true)
                }}
              >
                <span className="truncate">{user.username}</span>
                <span className="text-muted shrink-0 [&>svg]:size-3.5">
                  <ControlIcon name="pencil" />
                </span>
              </button>
            ) : (
              <span className="text-body truncate text-sm font-semibold">
                {user.username}
              </span>
            )}
            {isHost && (
              <span className="bg-attention-soft text-attention shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold">
                房主
              </span>
            )}
            {isMe && (
              <span className="text-accent shrink-0 text-[10px]">我</span>
            )}
          </div>
          <p className="text-muted mt-1 text-xs">{info}</p>
        </div>
      )}
      {children}
    </article>
  )
}
