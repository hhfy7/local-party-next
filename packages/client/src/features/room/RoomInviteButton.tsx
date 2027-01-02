import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { clipboardFailure } from '@/utils/clipboardFailure'
import './invite.css'

// Start writing during the tap. WebKit can drop user activation while we
// wait for the server to sign a passwordless invitation.
async function writeLink(link: Promise<string>) {
  let method = 'unavailable'
  try {
    const clipboard = navigator.clipboard
    if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
      method = 'write'
      await clipboard.write([new ClipboardItem({ 'text/plain': link })])
    } else if (clipboard?.writeText) {
      method = 'writeText'
      await clipboard.writeText(await link)
    } else {
      return clipboardFailure(method, undefined)
    }
    return null
  } catch (error) {
    return clipboardFailure(method, error)
  }
}

type Feedback =
  | { state: 'idle' | 'pending' | 'failed' | 'expired' }
  | { state: 'copied'; minutes: number; expiresAt: number | null }
  | {
      state: 'manual' | 'deferred'
      url: URL
      minutes: number
      expiresAt: number | null
    }

type InviteProps = { roomId: string; onCopied?: (() => void) | undefined }

export function RoomInviteButton({ roomId, onCopied }: InviteProps) {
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
      onCopied={onCopied}
      roomId={roomId}
      instanceId={instanceId}
      connected={connected}
    />
  )
}

function InviteCopy({
  onCopied,
  roomId,
  instanceId,
  connected,
}: InviteProps & {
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
    const url = new URL(window.location.origin)
    url.pathname = window.location.pathname
    url.searchParams.set('session', instanceId)
    const requestedAt = Date.now()
    setFeedback({ state: 'pending' })
    let failure = '无法生成邀请链接，请检查房间连接后重试'
    let replyCode: string | undefined
    let minutes = 0
    const link = socket
      .timeout(5000)
      .emitWithAck('generate_invite_token', { roomId })
      .then(reply => {
        if (!reply.success) {
          replyCode = reply.code
          failure = reply.error || failure
        }
        if (!trigger.current || !reply.success) throw new Error(failure)
        minutes = reply.minutes ?? 0
        if (reply.token)
          url.hash = new URLSearchParams({ token: reply.token }).toString()
        return url.href
      })
    // A denied write can settle before the room reply. We still need the URL
    // for manual copy, but never expose one if authorization failed.
    const writeResult = writeLink(link)
    try {
      await link
    } catch {
      if (!trigger.current) return
      console.warn('生成邀请链接失败', {
        stage: replyCode ? 'reply' : 'request',
        code: replyCode,
        elapsedMs: Date.now() - requestedAt,
        connected: socket.connected,
      })
      setFeedback({ state: 'failed' })
      toast.error(failure)
      return
    }
    const writeFailure = await writeResult
    if (!trigger.current) return
    const expiresAt = url.hash ? requestedAt + minutes * 60_000 : null
    if (expiresAt && Date.now() >= expiresAt) {
      setFeedback({ state: 'expired' })
    } else if (!writeFailure) {
      setFeedback({ state: 'copied', minutes, expiresAt })
      onCopied?.()
    } else {
      console.warn('邀请链接自动复制失败', writeFailure)
      // Don't take focus back from a chat draft after a delayed permission prompt.
      const busy =
        document.activeElement !== document.body &&
        document.activeElement !== trigger.current
      setFeedback({
        state: busy ? 'deferred' : 'manual',
        url,
        minutes,
        expiresAt,
      })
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
              : '邀请朋友'
        }
        title={connected ? '复制房间邀请链接' : '等待重新连接房间'}
        aria-busy={pending}
        disabled={!connected || !instanceId}
        aria-disabled={pending}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          void copyInvite()
        }}
        className="header-icon invite-icon"
      >
        <ControlIcon name={feedback.state === 'copied' ? 'check' : 'invite'} />
        <span>{pending ? '生成' : retry ? '重试' : '邀请朋友'}</span>
      </button>
      <span className="invite-result" role="status">
        {pending && '正在生成邀请链接…'}
        {feedback.state === 'deferred' && '请点邀请手动复制'}
        {feedback.state === 'copied' &&
          (feedback.expiresAt !== null ? (
            <>
              <span>免密链接已复制</span>{' '}
              <span>请私发，限 {feedback.minutes} 分钟</span>
            </>
          ) : (
            <>
              <span>已复制，请私发</span> <span>房间关闭前有效</span>
            </>
          ))}
        {feedback.state === 'expired' && '免密邀请已过期，请重新生成'}
      </span>
      {feedback.state === 'manual' && (
        <label className="invite-feedback">
          <span aria-hidden="true">请手动复制</span>
          <span className="sr-only">
            {feedback.url.hash
              ? `手动复制免密邀请链接（${feedback.minutes} 分钟有效）`
              : '手动复制房间链接（房间关闭前有效）'}
          </span>
          <input
            title="请长按或选中链接复制"
            autoFocus
            readOnly
            value={feedback.url.href}
            onFocus={event => event.currentTarget.select()}
            onCopy={event => {
              if (feedback.expiresAt && Date.now() >= feedback.expiresAt) {
                event.preventDefault()
                trigger.current?.focus({ preventScroll: true })
                setFeedback({ state: 'expired' })
              } else onCopied?.()
            }}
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
