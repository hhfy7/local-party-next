import { MemberActions } from './MemberActions'
import type { User } from '@local-party/shared'
import { memberPlayback } from './memberPlayback'
import { useAppStore } from '@/stores/useAppStore'
import { EditNameButton } from './NameEditor'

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
  queued: number
  editName?: (() => void) | undefined
  attention: boolean
  user: User
  isHost: boolean
  isMe: boolean
  amIHost: boolean
}

export function UserItem({
  queued,
  attention,
  user,
  isHost,
  isMe,
  amIHost,
  editName,
}: Props) {
  const status = useAppStore(s => memberPlayback(user, s))
  const { text: info, color } = display[status]
  return (
    <article
      data-attention={attention}
      tabIndex={-1}
      aria-label={user.username}
      className="member-card group flex min-w-0 items-center justify-between gap-2 rounded-xl p-2 md:shrink-0"
      title={info}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={`member-avatar ${color}`} aria-hidden="true">
          {user.username.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-body truncate text-sm font-semibold md:max-w-28">
              {user.username}
            </span>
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
      </div>
      {isMe && editName && <EditNameButton onClick={editName} />}
      {amIHost && !isMe && (
        <MemberActions key={user.id} user={user} queued={queued} />
      )}
    </article>
  )
}
