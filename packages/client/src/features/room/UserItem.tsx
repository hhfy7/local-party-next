import { useState } from 'react'
import { KickConfirmModal } from '@/features/room/KickConfirmModal'
import type { User } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { KickIcon } from '@/components/icons'

function status(user: User, isHost: boolean, host?: User) {
  if (!user.fileHash) return { color: 'bg-gray-400', text: '等待选择' }
  if (
    !isHost &&
    host?.fileHash &&
    (user.fileHash !== host.fileHash || user.fileSize !== host.fileSize)
  )
    return { color: 'bg-amber-600', text: '视频不匹配' }
  return {
    color: 'bg-emerald-600',
    text: isHost ? '已选片' : host?.fileHash ? '已就绪' : '已选择本地视频',
  }
}

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours
    ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}`
    : `${pad(minutes)}:${pad(secs)}`
}

interface Props {
  user: User
  isHost: boolean
  isMe: boolean
  amIHost: boolean
  host?: User
}

export function UserItem({ user, isHost, isMe, amIHost, host }: Props) {
  const socket = useAppStore(s => s.socket)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const info = status(user, isHost, host)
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
      className="group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-gray-100 bg-white p-3 shadow-sm md:shrink-0 md:gap-2 md:p-2"
      title={[info.text, user.fileName, duration].filter(Boolean).join(' · ')}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${info.color}`}
          aria-label={info.text}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-gray-900 md:max-w-20 md:text-xs">
              {user.username}
            </span>
            {isHost && (
              <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                房主
              </span>
            )}
            {isMe && (
              <span className="shrink-0 text-[10px] text-indigo-700">我</span>
            )}
          </div>
          <p className="mt-1 text-xs text-gray-600">
            {info.text}
            {duration && ` · ${duration}`}
          </p>
        </div>
      </div>
      {user.fileName && (
        <span className="max-w-24 truncate text-xs text-gray-600">
          {user.fileName}
        </span>
      )}
      {amIHost && !isMe && (
        <button
          type="button"
          aria-label={`移除成员 ${user.username}`}
          title="移出房间"
          onClick={() => setConfirm(true)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700 transition-colors hover:bg-red-100 md:h-7 md:w-7"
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
