import { useLayoutEffect, useRef, useState } from 'react'
import {
  canTransferHostTo,
  formatDuration,
  isActiveShare,
  type User,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { KickIcon } from '@/components/icons'
import { Button } from '@/components/ui/CinemaUI'
import { useAppStore } from '@/stores/useAppStore'
import { KickConfirmModal } from './KickConfirmModal'

export type MemberAction = 'kick' | 'transfer'

interface Props {
  user: User
  queued: number
  action: MemberAction | undefined
  open: (action: MemberAction) => void
  close: () => void
  pending: boolean
  setPending: (pending: boolean) => void
}

export function MemberActions({
  user,
  action,
  open,
  close,
  ...controls
}: Props) {
  const confirming = action === 'transfer'
  const trigger = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  useLayoutEffect(() => {
    if (!confirming && restore.current) {
      restore.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [confirming])
  const connected = useAppStore(s => s.connected && s.socket?.id === s.hostId)
  const eligible = useAppStore(s => canTransferHostTo(user, s.media))
  return (
    <>
      <div className={confirming ? 'hidden' : 'flex shrink-0 items-center'}>
        <button
          type="button"
          ref={trigger}
          aria-label={'移交房主给' + user.username}
          title={eligible ? '移交房主' : '对方可播放当前影片后才能移交'}
          disabled={controls.pending || !connected || !eligible}
          onClick={() => open('transfer')}
          className="text-accent hover:bg-accent-soft min-h-11 min-w-11 rounded-lg text-sm font-semibold disabled:opacity-40"
        >
          移交
        </button>
        <button
          type="button"
          aria-label={'移除成员 ' + user.username}
          title="移除成员"
          aria-haspopup="dialog"
          disabled={controls.pending || !connected}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            open('kick')
          }}
          className="text-muted hover:text-danger hover:bg-danger-soft grid size-11 place-items-center rounded-lg"
        >
          <KickIcon className="size-[18px]" />
        </button>
      </div>
      {action && (
        <Confirmation
          {...controls}
          user={user}
          transfer={confirming}
          close={() => {
            restore.current = confirming
            close()
          }}
        />
      )}
    </>
  )
}

function Confirmation({
  user,
  queued,
  transfer,
  close,
  pending,
  setPending,
}: Omit<Props, 'action' | 'open'> & { transfer: boolean }) {
  const confirmation = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    confirmation.current
      ?.closest('article')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [])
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
      setPending(false)
      close()
    }
  }
  if (!transfer)
    return (
      <KickConfirmModal
        user={user}
        onConfirm={submit}
        onCancel={cancel}
        pending={pending}
        disabled={!current}
      />
    )
  return (
    <div
      ref={confirmation}
      role="group"
      aria-label={'确认移交给' + target.name}
      className="transfer-confirm basis-full px-1 pt-1 pb-1 text-sm leading-relaxed wrap-anywhere"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          cancel()
        }
      }}
    >
      <div className="text-muted">
        <p>
          <strong className="text-body">{target.name}</strong>{' '}
          将成为房主，你将成为成员。
        </p>
        {media.source && (
          <p>
            {media.playback?.state === 'playing'
              ? '影片会暂停在当前进度，保留字幕和倍速。'
              : '影片会停在 ' +
                formatDuration(media.playback?.timestamp ?? 0) +
                '，保留字幕和倍速。'}
          </p>
        )}
        {sharing && <p>未结束的分享和邀请将取消。</p>}
        {queued > 0 && <p>本页的 {queued} 项待播将清空。</p>}
        {media.source?.kind === 'online' && media.source.series && (
          <p>当前连播将停止。</p>
        )}
      </div>
      {!eligible && (
        <p className="text-attention text-sm" role="status">
          {!current || target.revision !== media.revision
            ? '房间或成员信息已变化，请重新打开。'
            : '对方在线并可播放当前影片后才能移交。'}
        </p>
      )}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button autoFocus disabled={pending} onClick={cancel}>
          取消
        </Button>
        <Button
          variant="primary"
          disabled={pending || !eligible}
          onClick={submit}
        >
          {pending ? '移交中…' : '确认移交'}
        </Button>
      </div>
    </div>
  )
}
