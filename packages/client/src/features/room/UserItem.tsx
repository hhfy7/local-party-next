import { useState } from 'react'
import { KickConfirmModal } from '@/features/room/KickConfirmModal'
import { formatDuration, type User } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { EditNameButton } from './NameEditor'
import { KickIcon } from '@/components/icons'

function status(
  user: User,
  isHost: boolean,
  onlineRevision?: number,
  host?: User,
  youtube = false,
) {
  if (onlineRevision !== undefined) {
    if (user.onlinePlayback?.revision !== onlineRevision)
      return {
        color: 'bg-attention',
        text:
          !isHost && user.followState === 'blocked'
            ? '等待手动播放'
            : youtube
              ? '等待首播'
              : '加载中',
      }
    if (user.onlinePlayback.status === 'failed')
      return { color: 'bg-attention', text: '加载异常' }
  } else if (!user.fileHash)
    return {
      color: 'bg-disabled',
      text: isHost
        ? '正在选片'
        : host?.fileHash
          ? '需要同一文件'
          : '等待房主选片',
    }
  if (
    !isHost &&
    host?.fileHash &&
    (user.fileHash !== host.fileHash || user.fileSize !== host.fileSize)
  )
    return { color: 'bg-attention', text: '视频不匹配' }
  if (!isHost && user.followState === 'local')
    return { color: 'bg-attention', text: '本地观看' }
  if (!isHost && user.followState === 'blocked')
    return { color: 'bg-attention', text: '等待手动播放' }
  if (!isHost && user.followState === 'waiting')
    return { color: 'bg-attention', text: '缓冲等待' }
  return {
    color: 'bg-ready',
    text: isHost
      ? '已选片'
      : host?.fileHash || onlineRevision !== undefined
        ? '已就绪'
        : '已选择本地视频',
  }
}

interface Props {
  editName?: () => void
  user: User
  isHost: boolean
  isMe: boolean
  amIHost: boolean
  host?: User
}

export function UserItem({
  user,
  isHost,
  isMe,
  amIHost,
  host,
  editName,
}: Props) {
  const socket = useAppStore(s => s.socket)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const onlineRevision = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.revision : undefined,
  )
  const youtube = useAppStore(
    s =>
      s.media.source?.kind === 'online' && s.media.source.player === 'youtube',
  )
  const info = status(user, isHost, onlineRevision, host, youtube)
  const duration =
    user.videoDuration === undefined ? '' : formatDuration(user.videoDuration)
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
      title={[info.text, user.fileName, duration].filter(Boolean).join(' · ')}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={`member-avatar ${info.color}`} aria-label={info.text}>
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
          <p className="text-muted mt-1 text-xs">
            {info.text}
            {duration && ` · ${duration}`}
          </p>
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
