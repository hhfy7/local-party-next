import { useShallow } from 'zustand/react/shallow'
import { useState } from 'react'
import { KickConfirmModal } from '@/features/room/KickConfirmModal'
import {
  type RoomMedia,
  type User,
  isMatched,
  canPlay,
} from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { EditNameButton } from './NameEditor'
import { KickIcon } from '@/components/icons'

function status(user: User, isHost: boolean, media: RoomMedia) {
  if (!media.source)
    return { color: 'bg-disabled', text: isHost ? '正在选片' : '等待房主选片' }
  if (media.source.kind === 'file' && !isMatched(user, media))
    return { color: 'bg-disabled', text: '需要同一文件' }
  if (user.playbackStatus === 'failed')
    return { color: 'bg-attention', text: '加载异常' }
  if (!isHost && user.followState === 'blocked')
    return { color: 'bg-attention', text: '等待手动播放' }
  if (!isHost && user.followState === 'unsupportedRate')
    return { color: 'bg-attention', text: '不支持当前倍速' }
  if (!canPlay(user, media))
    return {
      color: 'bg-attention',
      text:
        media.source.kind === 'online' && media.source.player === 'youtube'
          ? '等待首播'
          : '加载中',
    }
  if (isHost) {
    switch (media.playback?.state) {
      case 'playing':
        return { color: 'bg-ready', text: '播放中' }
      case 'waiting':
        return { color: 'bg-attention', text: '缓冲等待' }
      case 'ended':
        return { color: 'bg-ready', text: '已结束' }
      case undefined:
      case 'paused':
        return {
          color: 'bg-ready',
          text: media.playback?.sequence ? '房间已暂停' : '已选片',
        }
    }
  }
  if (user.followState === 'paused')
    return { color: 'bg-attention', text: '临时暂停' }
  if (user.followState === 'waiting')
    return { color: 'bg-attention', text: '缓冲等待' }
  return {
    color: 'bg-ready',
    text: user.followState === 'following' ? '跟随房主' : '可播放',
  }
}

interface Props {
  editName?: (() => void) | undefined
  user: User
  isHost: boolean
  isMe: boolean
  amIHost: boolean
}

export function UserItem({ user, isHost, isMe, amIHost, editName }: Props) {
  const socket = useAppStore(s => s.socket)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const { text: info, color } = useAppStore(
    useShallow(s => status(user, isHost, s.media)),
  )
  const kick = async () => {
    if (!socket?.connected || pending) return
    setPending(true)
    try {
      const reply = await socket
        .timeout(5000)
        .emitWithAck('kick_user', { targetUserId: user.id })
      if (!reply.success) toast.error(reply.error || '移除失败')
      else toast.success('已移除')
    } catch {
      toast.error('无法确认移除，请检查连接后重试')
    } finally {
      setPending(false)
      setConfirm(false)
    }
  }
  return (
    <article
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
        <button
          type="button"
          aria-label={`移除成员 ${user.username}`}
          title="移出房间"
          onClick={() => setConfirm(true)}
          className="text-muted hover:text-danger hover:bg-danger-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors md:h-7 md:w-7"
        >
          <KickIcon className="h-4 w-4" />
        </button>
      )}
      {confirm && (
        <KickConfirmModal
          user={user}
          onConfirm={kick}
          onCancel={() => setConfirm(false)}
          pending={pending}
        />
      )}
    </article>
  )
}
