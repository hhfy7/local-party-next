import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import { getLastRoom, clearLastRoom, getNickname } from '@/utils/storage'
import { requestRoom, cancelRoomRequest } from '@/features/room/roomRequests'
import {
  CreateIcon,
  JoinIcon,
  BackIcon,
  RejoinIcon,
  EyeOffIcon,
  EyeIcon,
} from '@/components/icons'

const field =
  'min-h-12 w-full rounded-xl border border-gray-300 bg-white px-4 text-base text-gray-900 placeholder:text-gray-500 focus-visible:outline-2 focus-visible:outline-indigo-600'
type View = 'menu' | 'create' | 'join'

export function LandingPage() {
  const navigate = useNavigate()
  const connect = useAppStore(s => s.connect)
  const connected = useAppStore(s => s.connected)
  const leaveRoom = useAppStore(s => s.leaveRoom)
  const [view, setView] = useState<View>('menu')
  const [lastRoom, setLastRoom] = useState(getLastRoom)
  const [username, setUsername] = useState(() => getNickname() || '')
  const [roomName, setRoomName] = useState('')
  const [roomCode, setRoomCode] = useState('')
  const [password, setPassword] = useState('')
  const [visiblePassword, setVisiblePassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    cancelRoomRequest()
    leaveRoom()
    connect()
    return cancelRoomRequest
  }, [leaveRoom, connect])

  const switchView = (next: View) => {
    setError('')
    setPassword('')
    setVisiblePassword(false)
    setView(next)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!connected || pending || !username.trim() || view === 'menu') return
    setPending(true)
    setError('')
    const reply = await (view === 'create'
      ? requestRoom({
          kind: 'create',
          input: { username: username.trim(), roomName, password },
        })
      : requestRoom({
          kind: 'join',
          input: { username: username.trim(), roomId: roomCode, password },
        }))
    setPending(false)
    if (reply.success) navigate(`/room/${reply.roomId}`)
    else setError(reply.error || '无法进入房间')
  }

  const creating = view === 'create'
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-gray-50 px-4 py-8 text-gray-900">
      {view === 'menu' ? (
        <div className="animate-fade-in-up w-full max-w-2xl">
          <header className="mb-8 text-center md:mb-12">
            <div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-200">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="h-9 w-9"
              >
                <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
                <path d="m10 8 6 4-6 4z" fill="var(--color-indigo-600)" />
              </svg>
            </div>
            <h1 className="text-4xl font-black tracking-tight md:text-5xl">
              Local Party
            </h1>
            <p className="mt-3 text-gray-600">异地同屏，共享本地高清画质</p>
          </header>
          {lastRoom && (
            <div className="mb-5 flex items-center gap-2 rounded-2xl border border-indigo-100 bg-white p-2 shadow-sm">
              <button
                type="button"
                onClick={() => navigate(`/room/${lastRoom}`)}
                className="flex flex-1 items-center gap-3 rounded-xl px-3 py-3 text-left font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <RejoinIcon className="h-6 w-6" /> 回到房间 {lastRoom}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearLastRoom()
                  setLastRoom(null)
                }}
                aria-label="忘记此房间"
                className="min-h-11 rounded-lg px-3 text-sm text-gray-600 hover:bg-gray-100"
              >
                忘记
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 md:gap-5">
            {(
              [
                {
                  mode: 'create',
                  title: '创建房间',
                  caption: '新建一个放映室',
                  Icon: CreateIcon,
                },
                {
                  mode: 'join',
                  title: '加入房间',
                  caption: '输入房间代码',
                  Icon: JoinIcon,
                },
              ] as const
            ).map(({ mode, title, caption, Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => switchView(mode)}
                className="group flex min-h-44 flex-col items-center justify-center gap-3 rounded-2xl border border-gray-200 bg-white p-4 text-center shadow-sm transition-transform duration-150 hover:-translate-y-0.5 active:scale-[0.98] md:min-h-56"
              >
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-indigo-50 text-indigo-700">
                  <Icon className="h-8 w-8" />
                </span>
                <span className="text-lg font-semibold md:text-2xl">
                  {title}
                </span>
                <span className="text-sm text-gray-600">{caption}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <section className="animate-fade-in-up w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-sm md:p-8">
          <button
            type="button"
            aria-label="返回首页菜单"
            disabled={pending}
            onClick={() => switchView('menu')}
            className="mb-3 flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold text-gray-600 hover:text-indigo-700"
          >
            <BackIcon className="h-5 w-5" /> 返回
          </button>
          <h1 className="text-2xl font-bold">
            {creating ? '创建新房间' : '加入房间'}
          </h1>
          <form
            onSubmit={submit}
            aria-busy={pending}
            className="mt-5 space-y-4"
            onKeyDown={event => {
              if (event.key === 'Enter' && event.nativeEvent.isComposing)
                event.preventDefault()
            }}
          >
            <label className="block space-y-1.5 text-sm font-semibold">
              你的昵称
              <input
                required
                autoComplete="nickname"
                readOnly={pending}
                maxLength={12}
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder={creating ? '例如: Jack' : '例如: Rose'}
                className={field}
              />
            </label>
            {creating ? (
              <label className="block space-y-1.5 text-sm font-semibold">
                房间名称
                <input
                  readOnly={pending}
                  maxLength={30}
                  value={roomName}
                  onChange={e => setRoomName(e.target.value)}
                  placeholder="例如: 周末电影"
                  className={field}
                />
              </label>
            ) : (
              <label className="block space-y-1.5 text-sm font-semibold">
                房间代码
                <input
                  required
                  readOnly={pending}
                  maxLength={5}
                  pattern="[A-Za-z0-9]{5}"
                  value={roomCode}
                  onChange={e => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="输入5位代码"
                  className={field + ' text-center font-mono tracking-widest'}
                />
              </label>
            )}
            <div>
              <label
                htmlFor="room-password"
                className="mb-1.5 block text-sm font-semibold"
              >
                房间密码（可选）
              </label>
              <div className="relative">
                <input
                  id="room-password"
                  readOnly={pending}
                  type={visiblePassword ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  value={password}
                  onChange={e =>
                    setPassword(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="4 位数字"
                  maxLength={4}
                  className={field + ' pr-12'}
                />
                <button
                  type="button"
                  aria-label={visiblePassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setVisiblePassword(v => !v)}
                  className="absolute inset-y-0 right-1 grid min-w-11 place-items-center rounded-lg text-gray-600"
                >
                  {visiblePassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending || !connected || !username.trim()}
              className="min-h-12 w-full rounded-xl bg-indigo-700 px-4 font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-50"
            >
              {pending ? '正在进入…' : creating ? '立即创建' : '加入房间'}
            </button>
          </form>
        </section>
      )}
      <p
        role="status"
        className="mt-6 flex items-center gap-2 text-xs text-gray-600"
      >
        <span
          className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-600' : 'bg-amber-600'}`}
        />
        {connected ? '服务器已就绪' : '正在连接服务器…'}
      </p>
    </main>
  )
}
