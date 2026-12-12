import { DiagnosticNotice } from './DiagnosticNotice'
import { MAX_USERNAME_LEN, normalizeNickname } from '@local-party/shared'
import { useState, type FormEvent } from 'react'
import { BackIcon, EyeIcon, EyeOffIcon } from '@/components/icons'
import { getNickname } from '@/utils/storage'

interface JoinModalProps {
  roomId: string
  onJoin: (name: string, password?: string) => void
  onBack: () => void
  inviteStatus: 'none' | 'pending' | 'invalid'
  error: string
  pending: boolean
  connected: boolean
}

import { Brand, ThemeControl, fieldClass } from '@/components/ui/CinemaUI'

const fieldStyle = fieldClass

export function JoinModal({
  roomId,
  onJoin,
  onBack,
  inviteStatus,
  error,
  pending,
  connected,
}: JoinModalProps) {
  const [name, setName] = useState(() => getNickname() || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [forcePasswordMode, setForcePasswordMode] = useState(false)
  const useToken = inviteStatus === 'pending' && !forcePasswordMode
  const feedback =
    error ||
    (inviteStatus === 'invalid' ? '免密邀请已失效，请输入房间密码' : '')

  const handleJoin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (connected && !pending && normalizeNickname(name))
      onJoin(normalizeNickname(name), useToken ? undefined : password)
  }

  return (
    <main className="bg-page grid min-h-dvh place-items-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <section
        aria-labelledby="join-room-title"
        className="border-line bg-panel w-full max-w-sm rounded-2xl border p-5 shadow-sm sm:p-7"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <Brand />
          <ThemeControl />
        </div>
        <button
          type="button"
          onClick={onBack}
          disabled={pending}
          className="text-body hover:text-accent -ml-1 inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold"
        >
          <BackIcon className="h-4 w-4" />
          返回首页
        </button>
        <h1 id="join-room-title" className="text-body mt-1 text-2xl font-bold">
          加入房间 <span className="text-accent font-mono">{roomId}</span>
        </h1>
        <form
          onSubmit={handleJoin}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing)
              event.preventDefault()
          }}
          aria-busy={pending}
          className="mt-4 space-y-3"
        >
          <div>
            <label
              htmlFor="join-nickname"
              className="text-body mb-1 block text-sm font-semibold"
            >
              你的昵称
            </label>
            <input
              id="join-nickname"
              type="text"
              maxLength={MAX_USERNAME_LEN}
              autoComplete="nickname"
              className={fieldStyle}
              placeholder="例如: Jack"
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </div>
          {useToken ? (
            <div className="border-line bg-ready-soft text-ready flex items-center justify-between gap-2 rounded-xl border px-3 text-sm">
              <p>使用免密邀请</p>
              <button
                type="button"
                onClick={() => setForcePasswordMode(true)}
                className="text-ready min-h-11 shrink-0 rounded-lg font-semibold underline"
              >
                手动输入
              </button>
            </div>
          ) : (
            <div>
              <label
                htmlFor="join-password"
                className="text-body mb-1 block text-sm font-semibold"
              >
                房间密码
                {inviteStatus === 'none' && (
                  <span className="text-muted ml-1 font-normal">（可选）</span>
                )}
              </label>
              <div className="relative">
                <input
                  id="join-password"
                  type={showPassword ? 'text' : 'password'}
                  maxLength={4}
                  inputMode="numeric"
                  autoComplete="off"
                  className={`${fieldStyle} pr-12`}
                  placeholder={
                    inviteStatus === 'none'
                      ? '若有密码请填写'
                      : '输入 4 位房间密码'
                  }
                  value={password}
                  onChange={event =>
                    setPassword(
                      event.target.value.replace(/\D/g, '').slice(0, 4),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-body hover:text-accent absolute inset-y-0 right-0 grid min-w-11 place-items-center rounded-lg"
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </div>
          )}
          <DiagnosticNotice />
          {feedback && (
            <p role="alert" className="text-danger text-sm">
              {feedback}
            </p>
          )}
          <button
            type="submit"
            disabled={!connected || !normalizeNickname(name) || pending}
            className="bg-accent text-on-accent hover:bg-accent-hover min-h-11 w-full rounded-xl px-4 py-2.5 font-semibold disabled:opacity-50"
          >
            {pending ? '正在加入…' : connected ? '进入聚会' : '正在连接…'}
          </button>
        </form>
      </section>
    </main>
  )
}
