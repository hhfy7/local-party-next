import { useEffect, useRef, useState } from 'react'
import { INVITE_VALIDITY_MS } from '@local-party/shared'
import toast from 'react-hot-toast'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'

type Feedback =
  | { state: 'idle' | 'pending' | 'failed' | 'expired' }
  | { state: 'copied'; expiresAt: number | null }
  | { state: 'manual' | 'deferred'; url: URL; expiresAt: number | null }

export function RoomInviteButton({ roomId }: { roomId: string }) {
  const instanceId = useAppStore(s => s.instanceId)
  const requestId = useAppStore(s => s.requestId)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  // An invitation belongs to this admission. Invalidate the old control and
  // any outstanding reply even when the new room has the same short number.
  return (
    <InviteCopy
      key={[roomId, instanceId, requestId, connected].join('/')}
      roomId={roomId}
      instanceId={instanceId}
      connected={connected}
    />
  )
}

function InviteCopy({
  roomId,
  instanceId,
  connected,
}: {
  roomId: string
  instanceId: string | null
  connected: boolean
}) {
  const socket = useAppStore(state => state.socket)
  const trigger = useRef<HTMLButtonElement>(null)
  const [feedback, setFeedback] = useState<Feedback>({ state: 'idle' })
  const pending = feedback.state === 'pending'
  const retry = feedback.state === 'failed' || feedback.state === 'expired'

  useEffect(() => {
    if (feedback.state === 'idle' || feedback.state === 'pending') return
    const manual = feedback.state === 'manual'
    const remaining =
      'expiresAt' in feedback && feedback.expiresAt !== null
        ? feedback.expiresAt - Date.now()
        : Infinity
    const duration = manual ? remaining : Math.min(2600, remaining)
    if (!Number.isFinite(duration)) return
    const timer = window.setTimeout(() => {
      if (manual) trigger.current?.focus({ preventScroll: true })
      setFeedback({ state: duration === remaining ? 'expired' : 'idle' })
    }, duration)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copyInvite() {
    if (!socket || !instanceId || !connected || pending) return
    if (feedback.state === 'deferred') {
      setFeedback(
        feedback.expiresAt !== null && Date.now() >= feedback.expiresAt
          ? { state: 'expired' }
          : { ...feedback, state: 'manual' },
      )
      return
    }
    const url = new URL(window.location.href)
    url.search = new URLSearchParams({ session: instanceId }).toString()
    url.hash = ''
    const requestedAt = Date.now()
    setFeedback({ state: 'pending' })
    try {
      const reply = await socket
        .timeout(5000)
        .emitWithAck('generate_invite_token', { roomId })
      if (!trigger.current) return
      if (!reply.success) {
        setFeedback({ state: 'failed' })
        toast.error(reply.error || '无法生成邀请链接')
        return
      }

      if (reply.token)
        url.hash = new URLSearchParams({ token: reply.token }).toString()
      // Count conservatively from the request. The browser may leave the
      // clipboard permission prompt open longer than the invitation lasts.
      const expiresAt = reply.token ? requestedAt + INVITE_VALIDITY_MS : null
      let next: Feedback
      try {
        await navigator.clipboard.writeText(url.href)
        next = { state: 'copied', expiresAt }
      } catch {
        // 局域网 HTTP 或剪贴板权限受限时，显示可手动复制的完整链接。
        // The browser may ask for permission after the user has resumed typing.
        const busy =
          document.activeElement !== document.body &&
          document.activeElement !== trigger.current
        next = { state: busy ? 'deferred' : 'manual', url, expiresAt }
      }
      if (trigger.current)
        setFeedback(
          expiresAt !== null && Date.now() >= expiresAt
            ? { state: 'expired' }
            : next,
        )
    } catch {
      if (!trigger.current) return
      setFeedback({ state: 'failed' })
      toast.error('无法生成邀请链接，请检查房间连接后重试')
    }
  }

  return (
    <div className="invite-action">
      <button
        ref={trigger}
        type="button"
        aria-label={
          pending
            ? '正在生成房间邀请链接'
            : retry
              ? '重试复制房间邀请链接'
              : '复制房间邀请链接'
        }
        title={connected ? '复制房间邀请链接' : '等待重新连接房间'}
        aria-busy={pending}
        disabled={!connected || !instanceId || pending}
        onClick={copyInvite}
        className="header-icon invite-icon"
      >
        <ControlIcon name={feedback.state === 'copied' ? 'check' : 'invite'} />
        <span>{pending ? '生成' : retry ? '重试' : '邀请'}</span>
      </button>
      <span className="invite-result" role="status">
        {pending && '正在生成邀请链接…'}
        {feedback.state === 'deferred' && '请点邀请手动复制'}
        {feedback.state === 'copied' &&
          (feedback.expiresAt !== null ? (
            <>
              <span>已复制免密邀请链接</span>
              <span>（3 分钟有效）</span>
            </>
          ) : (
            <>
              <span>已复制房间链接</span>
              <span>（房间关闭前有效）</span>
            </>
          ))}
        {feedback.state === 'expired' && '免密邀请已过期，请重新生成'}
      </span>
      {feedback.state === 'manual' && (
        <label className="invite-feedback">
          {feedback.url.hash
            ? '手动复制免密邀请链接（3 分钟有效）'
            : '手动复制房间链接（房间关闭前有效）'}
          <input
            autoFocus
            readOnly
            value={feedback.url.href}
            onFocus={event => event.currentTarget.select()}
            onBlur={() => setFeedback({ state: 'idle' })}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                trigger.current?.focus({ preventScroll: true })
              }
            }}
          />
        </label>
      )}
    </div>
  )
}
