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

const fieldStyle =
  'min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-base text-gray-900 placeholder:text-gray-600 focus-visible:outline-2 focus-visible:outline-indigo-600'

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
    if (connected && !pending && name.trim())
      onJoin(name.trim(), useToken ? undefined : password)
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-gray-50 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <section
        aria-labelledby="join-room-title"
        className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7"
      >
        <button
          type="button"
          onClick={onBack}
          disabled={pending}
          className="-ml-1 inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold text-gray-700 hover:text-indigo-700"
        >
          <BackIcon className="h-4 w-4" />
          返回首页
        </button>
        <h1
          id="join-room-title"
          className="mt-1 text-2xl font-bold text-gray-900"
        >
          加入房间 <span className="font-mono text-indigo-700">{roomId}</span>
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
              className="mb-1 block text-sm font-semibold text-gray-800"
            >
              你的昵称
            </label>
            <input
              id="join-nickname"
              type="text"
              maxLength={12}
              autoComplete="nickname"
              className={fieldStyle}
              placeholder="例如: Jack"
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </div>
          {useToken ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-sm text-emerald-900">
              <p>使用免密邀请</p>
              <button
                type="button"
                onClick={() => setForcePasswordMode(true)}
                className="min-h-11 shrink-0 rounded-lg font-semibold text-emerald-800 underline"
              >
                手动输入
              </button>
            </div>
          ) : (
            <div>
              <label
                htmlFor="join-password"
                className="mb-1 block text-sm font-semibold text-gray-800"
              >
                房间密码
                {inviteStatus === 'none' && (
                  <span className="ml-1 font-normal text-gray-600">
                    （可选）
                  </span>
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
                  className="absolute inset-y-0 right-0 grid min-w-11 place-items-center rounded-lg text-gray-700 hover:text-indigo-700"
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </div>
          )}
          {feedback && (
            <p role="alert" className="text-sm text-red-700">
              {feedback}
            </p>
          )}
          <button
            type="submit"
            disabled={!connected || !name.trim() || pending}
            className="min-h-11 w-full rounded-xl bg-indigo-700 px-4 py-2.5 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
          >
            {pending ? '正在加入…' : connected ? '进入聚会' : '正在连接…'}
          </button>
        </form>
      </section>
    </main>
  )
}
