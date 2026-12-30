import { MemberName } from '@/components/ui/MemberName'
import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { useOverlayExit } from '@/components/ui/overlayMotion'
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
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
  const confirmation = action && (
    <Confirmation
      {...controls}
      user={user}
      transfer={confirming}
      close={() => {
        restore.current = confirming
        close()
      }}
    />
  )
  return (
    <>
      <div className="member-actions" hidden={confirming}>
        <button
          type="button"
          ref={trigger}
          aria-label={'移交房主给' + user.username}
          aria-description={'本场编号 ' + user.alias}
          title={
            user.awaitingReceipt
              ? '等待对方进入房间'
              : eligible
                ? '移交房主'
                : '对方可播放当前影片后才能移交'
          }
          disabled={controls.pending || !connected || !eligible}
          onClick={() => open('transfer')}
          className="text-accent hover:bg-accent-soft min-h-11 min-w-11 rounded-lg text-sm font-semibold disabled:opacity-40"
        >
          移交
        </button>
        <button
          type="button"
          aria-label={'移除成员 ' + user.username}
          aria-description={'本场编号 ' + user.alias}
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
      <OverlayPresence>{confirming && confirmation}</OverlayPresence>
      <OverlayPresence>{!confirming && confirmation}</OverlayPresence>
    </>
  )
}

function TransferSurface({
  confirmation,
  cancel,
  name,
  children,
}: {
  confirmation: RefObject<HTMLDivElement | null>
  cancel: () => void
  name: string
  children: ReactNode
}) {
  const { closing } = useOverlayExit(confirmation)
  return (
    <div
      ref={confirmation}
      role="group"
      aria-label={'确认移交给' + name}
      className="transfer-confirm"
      aria-hidden={closing || undefined}
      inert={closing}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          cancel()
        }
      }}
    >
      {children}
    </div>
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
    const row = confirmation.current?.closest('article')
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
      else if (document.activeElement === document.body)
        row?.focus({ preventScroll: true })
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
    <TransferSurface
      confirmation={confirmation}
      cancel={cancel}
      name={target.name}
    >
      <div className="text-muted">
        <p>
          <strong className="text-body">
            <MemberName name={target.name} alias={user.alias} />
          </strong>{' '}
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
      <div className="transfer-decisions">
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
    </TransferSurface>
  )
}
