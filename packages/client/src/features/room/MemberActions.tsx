import { useState } from 'react'
import {
  canTransferHostTo,
  formatDuration,
  isActiveShare,
  type User,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { KickIcon } from '@/components/icons'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/CinemaUI'
import { useAppStore } from '@/stores/useAppStore'
import { KickConfirmModal } from './KickConfirmModal'

export function MemberActions({
  user,
  queued,
}: {
  user: User
  queued: number
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-label={user.username + '的成员操作'}
        title="成员操作"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          setOpen(true)
        }}
        className="icon-action text-muted hover:text-body size-11 shrink-0 rounded-full tracking-wider"
      >
        •••
      </button>
      {open && (
        <Actions user={user} queued={queued} close={() => setOpen(false)} />
      )}
    </>
  )
}

function Actions({
  user,
  queued,
  close,
}: {
  user: User
  queued: number
  close: () => void
}) {
  const [action, setAction] = useState<'menu' | 'transfer' | 'kick'>('menu')
  const [pending, setPending] = useState(false)
  const [target] = useState(() => {
    const { instanceId, requestId, media } = useAppStore.getState()
    return {
      instanceId,
      requestId,
      revision: media.revision,
      name: user.username,
    }
  })
  const media = useAppStore(s => s.media)
  const sharing = useAppStore(s => s.messages.some(isActiveShare))
  const current = useAppStore(
    s =>
      s.connected &&
      s.socket?.id === s.hostId &&
      s.requestId === target.requestId &&
      s.instanceId === target.instanceId &&
      user.username === target.name,
  )
  const eligible =
    current &&
    target.revision === media.revision &&
    canTransferHostTo(user, media)
  const cancel = () => {
    if (!pending) close()
  }
  const submit = async () => {
    const { socket, instanceId } = useAppStore.getState()
    if (!socket?.connected || !current || pending) return
    const transfer = action === 'transfer'
    if (!instanceId || (transfer && !eligible)) return
    setPending(true)
    try {
      const reply = transfer
        ? await socket.timeout(5000).emitWithAck('transfer_host', {
            instanceId,
            revision: target.revision,
            targetUserId: user.id,
            targetClientId: user.clientId,
            targetName: target.name,
          })
        : await socket
            .timeout(5000)
            .emitWithAck('kick_user', { targetUserId: user.id })
      if (!reply.success) toast.error(reply.error)
      else if (!transfer) toast.success('已移除')
    } catch {
      toast.error('无法确认操作结果，请检查连接和成员列表')
    } finally {
      close()
    }
  }
  if (action === 'kick')
    return (
      <KickConfirmModal
        user={user}
        onConfirm={submit}
        onCancel={cancel}
        pending={pending}
      />
    )
  const transfer = action === 'transfer'
  return (
    <Dialog
      nearby
      key={action}
      title={
        transfer
          ? '将房主移交给' + target.name + '？'
          : target.name + ' · 成员操作'
      }
      onCancel={cancel}
    >
      {transfer && (
        <div className="text-body space-y-1 text-sm leading-relaxed">
          <p>
            {media.source &&
              (media.playback?.state === 'playing'
                ? '影片会暂停在当前进度，保留字幕和倍速。'
                : '影片会停在 ' +
                  formatDuration(media.playback?.timestamp ?? 0) +
                  '，保留字幕和倍速。')}
            你将成为成员。
          </p>
          {sharing && <p>未结束的分享和邀请将取消。</p>}
          {queued > 0 && <p>本页的 {queued} 项待播将清空。</p>}
          {media.source?.kind === 'online' && media.source.series && (
            <p>当前连播将停止。</p>
          )}
        </div>
      )}
      {!eligible && (
        <p className="text-attention text-sm" role="status">
          {!current || target.revision !== media.revision
            ? '房间或成员信息已变化，请重新打开。'
            : '对方在线并可播放当前影片后才能移交。'}
        </p>
      )}
      <div className="mt-4 grid gap-2">
        {!transfer && (
          <>
            <Button
              variant="primary"
              disabled={!eligible}
              onClick={() => setAction('transfer')}
            >
              移交房主
            </Button>
            <button
              disabled={!current}
              className="text-danger hover:bg-danger-soft min-h-11 rounded-xl font-semibold"
              onClick={() => setAction('kick')}
            >
              <KickIcon className="mr-2 inline size-4" />
              移除成员
            </button>
          </>
        )}
        <div className={transfer ? 'grid grid-cols-2 gap-3' : 'grid'}>
          <button
            autoFocus
            disabled={pending}
            onClick={cancel}
            className="bg-raised text-body hover:bg-line min-h-11 rounded-xl"
          >
            取消
          </button>
          {transfer && (
            <Button
              variant="primary"
              disabled={pending || !eligible}
              onClick={submit}
            >
              {pending ? '移交中…' : '确认移交'}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
