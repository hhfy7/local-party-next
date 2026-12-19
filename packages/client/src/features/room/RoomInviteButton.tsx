import { useEffect, useState } from 'react'
import { INVITE_VALIDITY_MS } from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/CinemaUI'
import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { useAppStore } from '@/stores/useAppStore'
import { InvitePrint } from './InvitePrint'
import { invitationMarkup } from './invitationCard'

type Props = { roomId: string; onFill: (url: string) => void }
type Invitation =
  | { state: 'pending' }
  | { state: 'expired' }
  | { state: 'failed'; message: string }
  | { state: 'ready'; url: string; expiresAt: number | null }
type Format = 'link' | 'card'
type Copy = { state: 'writing' | 'copied' | 'manual'; format: Format }

export function RoomInviteButton(props: Props) {
  const instanceId = useAppStore(s => s.instanceId)
  const requestId = useAppStore(s => s.requestId)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  return (
    <InviteAction
      key={[props.roomId, instanceId, requestId, connected].join('/')}
      {...props}
      instanceId={connected ? instanceId : null}
    />
  )
}

function InviteAction({
  roomId,
  instanceId,
  onFill,
}: Props & { instanceId: string | null }) {
  const socket = useAppStore(s => s.socket)
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [copy, setCopy] = useState<Copy | null>(null)
  const plain = new URL(window.location.href)
  plain.username = plain.password = plain.hash = ''
  plain.search = new URLSearchParams({ session: instanceId ?? '' }).toString()
  const ready = invitation?.state === 'ready' ? invitation : null
  const expiresAt = ready?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const timer = window.setTimeout(
      () => setInvitation({ state: 'expired' }),
      Math.max(0, expiresAt - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [expiresAt])

  // Prepare the link when opening, so both clipboard writes run directly
  // within the user's next tap, even on browsers with short-lived activation.
  async function prepare() {
    if (!instanceId || !socket) return
    const pending = { state: 'pending' } as const
    setInvitation(pending)
    setCopy(null)
    const started = Date.now()
    let result: Invitation
    try {
      const reply = await socket
        .timeout(5000)
        .emitWithAck('generate_invite_token', { roomId })
      if (!reply.success)
        result = { state: 'failed', message: reply.error || '无法生成邀请链接' }
      else {
        const url = new URL(plain)
        if (reply.token)
          url.hash = new URLSearchParams({ token: reply.token }).toString()
        const expiresAt = reply.token ? started + INVITE_VALIDITY_MS : null
        result =
          expiresAt && expiresAt <= Date.now()
            ? { state: 'expired' }
            : { state: 'ready', url: url.href, expiresAt }
      }
    } catch {
      result = { state: 'failed', message: '无法生成邀请链接，请检查房间连接' }
    }
    // Dismissal, a new attempt or changing rooms supersedes a late reply.
    setInvitation(current => (current === pending ? result : current))
  }
  async function write(format: Format) {
    if (!ready || copy?.state === 'writing') return
    if (expiresAt && Date.now() >= expiresAt)
      return setInvitation({ state: 'expired' })
    const request = { state: 'writing', format } as const
    setCopy(request)
    try {
      if (format === 'link') await navigator.clipboard.writeText(ready.url)
      else
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([ready.url], { type: 'text/plain' }),
            'text/html': new Blob([invitationMarkup(ready.url)], {
              type: 'text/html',
            }),
          }),
        ])
      setCopy(current =>
        current === request ? { state: 'copied', format } : current,
      )
    } catch {
      setCopy(current =>
        current === request ? { state: 'manual', format } : current,
      )
    }
    if (expiresAt && Date.now() >= expiresAt)
      setInvitation(current =>
        current === ready ? { state: 'expired' } : current,
      )
  }
  function close() {
    setInvitation(null)
    setCopy(null)
  }
  const card = copy?.format === 'card'
  const busy = copy?.state === 'writing'
  return (
    <>
      <button
        type="button"
        className="header-icon invite-icon"
        aria-label="邀请朋友"
        aria-haspopup="dialog"
        title={instanceId ? '邀请朋友' : '等待重新连接房间'}
        disabled={!instanceId}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          void prepare()
        }}
      >
        <ControlIcon name="invite" />
        邀请
      </button>
      <OverlayPresence>
        {invitation && (
          <Dialog sheet title="邀请朋友" onCancel={close}>
            <div className="invite-panel">
              <button
                type="button"
                aria-label="关闭邀请"
                className="header-icon invite-close"
                onClick={close}
              >
                <ControlIcon name="close" />
              </button>
              <InvitePrint roomId={roomId} />
              {invitation.state === 'failed' ||
              invitation.state === 'expired' ? (
                <>
                  <p role="alert">
                    {invitation.state === 'expired'
                      ? '免密邀请已过期，请重新生成。'
                      : invitation.message}
                  </p>
                  <Button variant="primary" onClick={prepare}>
                    重新生成邀请
                  </Button>
                </>
              ) : (
                <>
                  <div className="invite-controls">
                    <Button
                      variant="primary"
                      disabled={!ready || busy}
                      onClick={() => write('link')}
                    >
                      <ControlIcon
                        name={
                          copy?.state === 'copied' && !card ? 'check' : 'link'
                        }
                      />
                      复制链接
                    </Button>
                    <Button
                      disabled={!ready || busy}
                      onClick={() => write('card')}
                    >
                      <ControlIcon
                        name={
                          copy?.state === 'copied' && card ? 'check' : 'card'
                        }
                      />
                      复制卡片
                    </Button>
                  </div>
                  <div className="invite-note" role="status">
                    {!ready ? (
                      '正在生成邀请链接…'
                    ) : (
                      <>
                        {copy?.state === 'copied' ? (
                          <strong>
                            {card
                              ? '已复制图文邀请'
                              : expiresAt
                                ? '已复制免密邀请链接'
                                : '已复制房间链接'}
                          </strong>
                        ) : busy ? (
                          '正在复制…'
                        ) : copy?.state === 'manual' ? (
                          '无法自动复制，请长按下方链接。'
                        ) : (
                          '复制后发给朋友，部分应用只显示链接。'
                        )}
                        <span>
                          {expiresAt
                            ? '免密邀请自生成起 3 分钟有效，' +
                              new Date(expiresAt).toTimeString().slice(0, 8) +
                              ' 到期。'
                            : '房间关闭前有效。'}
                        </span>
                      </>
                    )}
                  </div>
                  {ready && copy?.state === 'manual' && (
                    <input
                      key={copy.format}
                      className="cinema-field"
                      autoFocus
                      readOnly
                      value={ready.url}
                      aria-label={
                        card
                          ? '手动复制图文邀请'
                          : expiresAt
                            ? '手动复制免密邀请链接'
                            : '手动复制房间链接'
                      }
                      onFocus={event => event.currentTarget.select()}
                      onCopy={event => {
                        if (expiresAt && Date.now() >= expiresAt) {
                          event.preventDefault()
                          setInvitation({ state: 'expired' })
                          return
                        }
                        const field = event.currentTarget
                        if (
                          !card ||
                          !event.clipboardData ||
                          field.selectionStart !== 0 ||
                          field.selectionEnd !== field.value.length
                        )
                          return
                        event.clipboardData.setData('text/plain', ready.url)
                        event.clipboardData.setData(
                          'text/html',
                          invitationMarkup(ready.url),
                        )
                        event.preventDefault()
                      }}
                    />
                  )}
                </>
              )}
              <Button
                className="invite-fill"
                variant="quiet"
                onClick={() => {
                  close()
                  onFill(plain.href)
                }}
              >
                填入本房聊天
                <ControlIcon name="arrow" />
              </Button>
            </div>
          </Dialog>
        )}
      </OverlayPresence>
    </>
  )
}
