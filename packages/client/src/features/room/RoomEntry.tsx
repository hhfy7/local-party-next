import {
  MAX_USERNAME_LEN,
  normalizeNickname,
  type RoomReply,
  type Failure,
} from '@local-party/shared'
import { useEffect, useState, useRef, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { BackIcon, EyeIcon, EyeOffIcon, RejoinIcon } from '@/components/icons'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useCreationPaused } from '@/components/ui/useMaintenance'
import { Button, fieldClass } from '@/components/ui/CinemaUI'
import { useAppStore } from '@/stores/useAppStore'
import { getNickname } from '@/utils/storage'
import { useLastRoom } from './useLastRoom'
import { EntryLayout } from './EntryLayout'
import type { SkyRef } from './ScreeningArt'
import { QuickStartFields } from './QuickStart'
import { useQuickStart, type QuickStart } from './useQuickStart'
import { DiagnosticNoticeButton } from './DiagnosticNotice'
import { parseRoomLink, roomPath } from './roomLink'

export type { QuickStart } from './useQuickStart'

interface Invitation {
  roomId: string
  onJoin: (name: string, password?: string) => void | Promise<void>
  inviteStatus: 'none' | 'pending' | 'invalid'
  pending: boolean
  error: Failure | null
}

interface Props {
  invitation?: Invitation
  onQuickStart?: (
    candidate: QuickStart,
    room: Extract<RoomReply, { success: true }>,
  ) => void
}

function needsPassword(failure: Failure | null | undefined) {
  return (
    failure &&
    [
      'invalid_invite',
      'password_required',
      'wrong_password',
      'password_cooldown',
    ].includes(failure.code)
  )
}

export function RoomEntry({ invitation, onQuickStart }: Props) {
  const navigate = useNavigate()
  const { state } = useLocation()
  const [ended, setEnded] = useState(!invitation && state === 'session_ended')
  const activeTab = useRef<HTMLButtonElement>(null)
  const requestRoom = useAppStore(s => s.requestRoom)
  const connected = useAppStore(s => s.connected)
  const [creating, setCreating] = useState(!invitation)
  const [name, setName] = useState(() => getNickname() || '')
  const [roomName, setRoomName] = useState('')
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [extra, setExtra] = useState(false)
  const [manual, setManual] = useState(false)
  const addressInput = useRef<HTMLInputElement>(null)
  const nicknameInput = useRef<HTMLInputElement>(null)
  const [invalidField, setInvalidField] = useState<'address' | 'nickname'>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { last, dismiss } = useLastRoom(!invitation && !busy)
  const target = creating ? null : parseRoomLink(address)
  const pending = invitation?.pending ?? busy
  const sky = useRef<SkyRef>(null)
  const quick = useQuickStart(creating, pending)
  const token =
    !manual &&
    (invitation ? invitation.inviteStatus === 'pending' : !!target?.token)
  const invalid = invitation?.inviteStatus === 'invalid'
  const passwordRequired = invalid || needsPassword(invitation?.error)
  const passwordInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (passwordRequired && !pending) passwordInput.current?.focus()
  }, [passwordRequired, pending])
  const feedback =
    error ||
    invitation?.error?.error ||
    (invalid ? '免密邀请已失效，请输入房间密码' : '')
  const username = normalizeNickname(name)
  const creationPaused = useCreationPaused()
  const canSubmit =
    !(creating && creationPaused) && connected && !pending && !quick.reading
  const createLabel =
    quick.candidate?.kind === 'online'
      ? '创建并放入影片'
      : quick.candidate?.kind === 'file'
        ? '创建并打开影片'
        : '创建并进入'

  useEffect(() => {
    // Do not replay a past invitation warning on Back after another visit.
    if (ended && state === 'session_ended')
      void navigate('/', { replace: true })
  }, [ended, state, navigate])

  function switchMode(create: boolean) {
    if (create === creating) return
    quick.choose()
    setCreating(create)
    setInvalidField(undefined)
    setPassword('')
    setExtra(false)
    setManual(false)
    setError('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    if (!creating && !invitation && !target) {
      setInvalidField('address')
      addressInput.current?.focus()
      return
    }
    if (!username) {
      setInvalidField('nickname')
      nicknameInput.current?.focus()
      return
    }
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
    if (reply.code === 'invalid_invite' || reply.code === 'password_cooldown')
      setManual(true)
    if (needsPassword(reply)) setExtra(true)
    setError(reply.error)
  }

  return (
    <EntryLayout picker={quick} sky={sky} invitation={!!invitation}>
      <form
        className="home-form"
        noValidate
        onSubmit={submit}
        aria-busy={pending}
        onKeyDown={e => {
          if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault()
        }}
      >
        {ended && (
          <div className="bg-accent-soft flex items-center justify-between gap-2 rounded-xl py-2 pr-2 pl-4">
            <div role="status">
              <strong>原场次已结束</strong>
              <p className="text-muted mt-0.5">请让朋友重新发送邀请。</p>
            </div>
            <button
              type="button"
              className="icon-action grid size-11 shrink-0 place-items-center"
              aria-label="关闭场次结束提示"
              onClick={() => {
                setEnded(false)
                activeTab.current?.focus({ preventScroll: true })
              }}
            >
              <ControlIcon name="close" />
            </button>
          </div>
        )}
        {invitation ? (
          <div>
            <div className="text-muted mb-2 flex flex-wrap items-center justify-between gap-x-2">
              <button
                type="button"
                className="text-action flex min-h-11 items-center gap-2"
                onClick={() => navigate('/')}
                disabled={pending}
              >
                <BackIcon className="h-4 w-4" />
                返回首页
              </button>
              <p className="text-xs">无需注册，先填个昵称</p>
            </div>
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
              ref={creating ? activeTab : null}
              type="button"
              disabled={pending}
              aria-pressed={creating}
              onClick={() => switchMode(true)}
              aria-label="创建房间"
              aria-describedby="create-hint"
            >
              创建房间
              <small id="create-hint">建好后邀请朋友</small>
            </button>
            <button
              ref={!creating ? activeTab : null}
              type="button"
              disabled={pending}
              aria-pressed={!creating}
              onClick={() => switchMode(false)}
              aria-label="加入房间"
              aria-describedby="join-hint"
            >
              加入房间
              <small id="join-hint">用房间号或邀请链接</small>
            </button>
          </div>
        )}
        {!creating && !invitation && (
          <div>
            <label>
              房间号或邀请链接
              <input
                ref={addressInput}
                aria-invalid={invalidField === 'address' || undefined}
                aria-describedby={
                  invalidField === 'address' ? 'address-error' : undefined
                }
                className={fieldClass}
                required
                readOnly={pending}
                autoComplete="off"
                spellCheck={false}
                value={address}
                placeholder="5 位房间号，或朋友发来的邀请链接"
                onChange={e => {
                  setAddress(e.target.value)
                  if (invalidField === 'address') setInvalidField(undefined)
                  setManual(false)
                  setError('')
                }}
              />
            </label>
            {invalidField === 'address' && (
              <p id="address-error" role="alert" className="text-danger mt-1">
                请输入 5 位房间号，或粘贴本站的邀请链接
              </p>
            )}
          </div>
        )}
        <div>
          <span
            id="nickname-hint"
            className="text-muted float-right text-[13px]"
          >
            进房后可修改
          </span>
          <label>
            你的昵称
            <input
              ref={nicknameInput}
              aria-invalid={invalidField === 'nickname' || undefined}
              aria-describedby={
                invalidField === 'nickname' ? 'nickname-error' : 'nickname-hint'
              }
              className={fieldClass}
              required
              readOnly={pending}
              maxLength={MAX_USERNAME_LEN}
              autoComplete="nickname"
              placeholder="取个昵称，让朋友认出你"
              value={name}
              onFocus={e =>
                sky.current?.respond(e.currentTarget.value.length, 'focus')
              }
              onChange={e => {
                setName(e.target.value)
                if (
                  invalidField === 'nickname' &&
                  normalizeNickname(e.target.value)
                )
                  setInvalidField(undefined)
                sky.current?.respond(e.currentTarget.value.length, 'input')
              }}
            />
          </label>
          {invalidField === 'nickname' && (
            <p id="nickname-error" role="alert" className="text-danger mt-1">
              请输入昵称
            </p>
          )}
        </div>
        {creating && (
          <QuickStartFields
            picker={quick}
            onJoin={link => {
              switchMode(false)
              setAddress(link)
              nicknameInput.current?.focus()
            }}
          />
        )}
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
              改用密码
            </button>
          </div>
        ) : (
          <>
            {!passwordRequired && (
              <button
                type="button"
                className="text-action entry-more"
                aria-expanded={extra}
                onClick={() => setExtra(!extra)}
              >
                <ControlIcon name="chevron" />
                {creating
                  ? '房间名和密码'
                  : invitation
                    ? '有房间密码？'
                    : '房间密码'}
                {password ? (
                  <small>已设置</small>
                ) : (
                  !invitation && <small className="entry-optional">可选</small>
                )}
              </button>
            )}
            {(passwordRequired || extra) && (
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
                  inputRef={passwordInput}
                  value={password}
                  readOnly={pending}
                  placeholder={
                    invitation ? '输入 4 位房间密码' : '4 位数字，可留空'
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
        {!invalidField && feedback && (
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
              onClick={() => navigate(roomPath(last))}
            >
              <RejoinIcon className="h-4 w-4" />
              回到房间 <strong>{last.roomId}</strong>
            </button>
            <button
              type="button"
              aria-label="移除上次房间记录"
              className="icon-action"
              title="移除本地记录"
              onClick={dismiss}
            >
              <ControlIcon name="close" />
            </button>
          </div>
        )}
      </form>
    </EntryLayout>
  )
}

function PasswordField({
  inputRef,
  value,
  readOnly,
  placeholder,
  onChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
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
          ref={inputRef}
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
