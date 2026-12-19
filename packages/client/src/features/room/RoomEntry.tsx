import {
  MAX_USERNAME_LEN,
  normalizeNickname,
  type RoomReply,
} from '@local-party/shared'
import { useEffect, useState, type DragEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { BackIcon, EyeIcon, EyeOffIcon, RejoinIcon } from '@/components/icons'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Brand, Button, fieldClass } from '@/components/ui/CinemaUI'
import { useAppStore } from '@/stores/useAppStore'
import {
  clearLastRoom,
  getLastRoom,
  getNickname,
  getRoomSession,
} from '@/utils/storage'
import { EntryArt, QuickStartFields } from './QuickStart'
import { useQuickStart, type QuickStart } from './useQuickStart'
import { RoomAppearance } from './RoomAppearance'
import { DiagnosticNoticeButton } from './DiagnosticNotice'
import { parseRoomLink, roomPath } from './roomLink'

export type { QuickStart } from './useQuickStart'

// A file dropped just outside the artwork must not navigate away from the form.
function preventFileNavigation(event: DragEvent) {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault()
}

interface Invitation {
  roomId: string
  onJoin: (name: string, password?: string) => void | Promise<void>
  inviteStatus: 'none' | 'pending' | 'invalid'
  pending: boolean
  error: string
}

interface Props {
  invitation?: Invitation
  onQuickStart?: (
    candidate: QuickStart,
    room: Extract<RoomReply, { success: true }>,
  ) => void
}

export function RoomEntry({ invitation, onQuickStart }: Props) {
  const navigate = useNavigate()
  const requestRoom = useAppStore(s => s.requestRoom)
  const connected = useAppStore(s => s.connected)
  const [creating, setCreating] = useState(!invitation)
  const [name, setName] = useState(() => getNickname() || '')
  const [roomName, setRoomName] = useState('')
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [extra, setExtra] = useState(false)
  const [manual, setManual] = useState(false)
  const [last, setLast] = useState(getLastRoom)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const target = creating ? null : parseRoomLink(address)
  const pending = invitation?.pending ?? busy
  const quick = useQuickStart(creating, pending)
  const token =
    !manual &&
    (invitation ? invitation.inviteStatus === 'pending' : !!target?.token)
  const invalid = invitation?.inviteStatus === 'invalid'
  const feedback =
    error ||
    invitation?.error ||
    (invalid ? '免密邀请已失效，请输入房间密码' : '')
  const username = normalizeNickname(name)
  const canSubmit = connected && !pending && !!username && !quick.reading
  const createLabel =
    quick.candidate?.kind === 'online'
      ? '创建并放入影片'
      : quick.candidate?.kind === 'file'
        ? '创建并打开影片'
        : '创建并进入'

  useEffect(() => {
    if (invitation) return
    const sync = () => setLast(getLastRoom())
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [invitation])

  function switchMode(create: boolean) {
    if (create === creating) return
    quick.choose()
    setCreating(create)
    setPassword('')
    setExtra(false)
    setManual(false)
    setError('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    if (!token && password && password.length !== 4) {
      setExtra(true)
      setError('请输入 4 位数字密码')
      return
    }
    if (invitation) {
      setError('')
      await invitation.onJoin(username, token ? undefined : password)
      return
    }
    if (!creating && !target)
      return setError('请输入 5 位房间号或本站的邀请链接')
    setError('')
    setBusy(true)
    const reply = await requestRoom(
      target
        ? {
            kind: 'join',
            input: {
              username,
              roomId: target.roomId,
              ...(target.instanceId !== undefined && {
                instanceId: target.instanceId,
              }),
              ...(token && target.token
                ? { token: target.token }
                : { password }),
            },
          }
        : { kind: 'create', input: { username, roomName, password } },
    )
    if (reply.success) {
      if (creating && quick.candidate) onQuickStart?.(quick.candidate, reply)
      await navigate(roomPath(reply))
      return
    }
    setBusy(false)
    if (reply.code === 'session_ended' || reply.code === 'room_missing')
      setLast(getLastRoom())
    if (reply.code === 'invalid_invite') setManual(true)
    if (
      ['invalid_invite', 'password_required', 'wrong_password'].includes(
        reply.code,
      )
    )
      setExtra(true)
    setError(reply.error)
  }

  return (
    <main
      className="cinema-home"
      onDragOver={preventFileNavigation}
      onDrop={preventFileNavigation}
    >
      <header className="cinema-topbar">
        <Brand />
        <div className="flex items-center gap-2">
          {!invitation && (
            <a
              className="text-action text-muted flex min-h-11 items-center gap-1 text-sm"
              title="需站点管理口令"
              href={import.meta.env.BASE_URL + 'admin'}
            >
              <svg
                aria-hidden="true"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              >
                <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z" />
                <path d="m8 11 3 3 5-5" />
              </svg>
              房间管理
            </a>
          )}
          <RoomAppearance />
        </div>
      </header>
      <div className="home-split">
        <EntryArt picker={quick} />
        <section className="home-content">
          <form
            className="home-form"
            onSubmit={submit}
            aria-busy={pending}
            onKeyDown={e => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing)
                e.preventDefault()
            }}
          >
            {invitation ? (
              <div>
                <button
                  type="button"
                  className="text-action text-muted mb-2 flex min-h-11 items-center gap-2"
                  onClick={() => navigate('/')}
                  disabled={pending}
                >
                  <BackIcon className="h-4 w-4" />
                  返回首页
                </button>
                <h2 className="text-xl font-semibold">
                  加入房间{' '}
                  <span className="text-accent font-mono tracking-wider">
                    {invitation.roomId}
                  </span>
                </h2>
              </div>
            ) : (
              <div
                role="group"
                className="tab-strip entry-tabs"
                aria-label="进入方式"
              >
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={creating}
                  onClick={() => switchMode(true)}
                >
                  创建房间
                </button>
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={!creating}
                  onClick={() => switchMode(false)}
                >
                  加入房间
                </button>
              </div>
            )}
            {!creating && !invitation && (
              <label>
                房间号或邀请链接
                <input
                  className={fieldClass}
                  required
                  readOnly={pending}
                  autoComplete="off"
                  spellCheck={false}
                  value={address}
                  placeholder="5 位房间号或邀请链接"
                  onChange={e => {
                    setAddress(e.target.value)
                    setManual(false)
                    setError('')
                  }}
                />
              </label>
            )}
            <label>
              你的昵称
              <input
                className={fieldClass}
                required
                readOnly={pending}
                maxLength={MAX_USERNAME_LEN}
                autoComplete="nickname"
                placeholder="例如: Jack"
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </label>
            {creating && <QuickStartFields picker={quick} />}
            {token ? (
              <div className="text-ready flex items-center justify-between">
                使用免密邀请
                <button
                  type="button"
                  disabled={pending}
                  className="min-h-11 underline"
                  onClick={() => {
                    setManual(true)
                    setExtra(true)
                  }}
                >
                  手动输入
                </button>
              </div>
            ) : (
              <>
                {!invitation && (
                  <button
                    type="button"
                    className="text-action entry-more"
                    aria-expanded={extra}
                    onClick={() => setExtra(!extra)}
                  >
                    <ControlIcon name="chevron" />
                    {creating ? '房间名和密码' : '房间密码'}
                    <small>{password ? '已设置' : '可选'}</small>
                  </button>
                )}
                {(invitation || extra) && (
                  <>
                    {creating && (
                      <label>
                        房间名称
                        <input
                          className={fieldClass}
                          value={roomName}
                          onChange={e => setRoomName(e.target.value)}
                          readOnly={pending}
                          maxLength={30}
                          placeholder={(username || '我') + '的房间'}
                        />
                      </label>
                    )}
                    <PasswordField
                      value={password}
                      readOnly={pending}
                      placeholder={
                        invalid
                          ? '输入 4 位房间密码'
                          : invitation
                            ? '若有密码请填写'
                            : '4 位数字，可留空'
                      }
                      onChange={value => {
                        setPassword(value)
                        setError('')
                      }}
                    />
                  </>
                )}
              </>
            )}
            {feedback && (
              <div role="alert" className="text-danger">
                {feedback}
              </div>
            )}
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              {pending
                ? '正在进入…'
                : !connected
                  ? '正在连接…'
                  : creating
                    ? createLabel
                    : '进入房间'}
              <ControlIcon name="arrow" />
            </Button>
            <DiagnosticNoticeButton />
            {last && !invitation && !extra && (
              <div className="home-resume">
                <button
                  type="button"
                  className="text-action"
                  disabled={pending}
                  onClick={() =>
                    navigate(
                      roomPath({
                        roomId: last,
                        instanceId: getRoomSession(last)?.instanceId,
                      }),
                    )
                  }
                >
                  <RejoinIcon className="h-4 w-4" />
                  回到房间 <strong>{last}</strong>
                </button>
                <button
                  type="button"
                  aria-label="移除上次房间记录"
                  className="icon-action"
                  title="移除本地记录"
                  onClick={() => {
                    clearLastRoom()
                    setLast(getLastRoom())
                  }}
                >
                  <ControlIcon name="close" />
                </button>
              </div>
            )}
          </form>
        </section>
      </div>
    </main>
  )
}

function PasswordField({
  value,
  readOnly,
  placeholder,
  onChange,
}: {
  value: string
  readOnly: boolean
  placeholder: string
  onChange: (password: string) => void
}) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label htmlFor="room-password">房间密码</label>
      <div className="relative mt-2">
        <input
          id="room-password"
          className={fieldClass + ' pr-12'}
          autoComplete="off"
          type={show ? 'text' : 'password'}
          maxLength={4}
          inputMode="numeric"
          readOnly={readOnly}
          value={value}
          placeholder={placeholder}
          onChange={e =>
            onChange(e.target.value.replace(/\D/g, '').slice(0, 4))
          }
        />
        <button
          type="button"
          className="icon-action text-muted absolute inset-y-0 right-0 grid w-12 place-items-center"
          aria-label={show ? '隐藏密码' : '显示密码'}
          onClick={() => setShow(!show)}
        >
          {show ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
    </div>
  )
}
