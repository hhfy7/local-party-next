import { DiagnosticNotice } from '@/features/room/DiagnosticNotice'
import { videoSiteNames } from '@local-party/shared/videoLinks'
import {
  ROOM_CAPACITY,
  MAX_USERNAME_LEN,
  normalizeNickname,
} from '@local-party/shared'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import {
  roomPath,
  getLastRoom,
  clearLastRoom,
  getNickname,
} from '@/utils/storage'
import { requestRoom, cancelRoomRequest } from '@/features/room/roomRequests'
import { BackIcon, RejoinIcon, EyeOffIcon, EyeIcon } from '@/components/icons'

import {
  Brand,
  Button,
  ThemeControl,
  StatusBadge,
  fieldClass,
} from '@/components/ui/CinemaUI'
import { CinemaArtwork } from '@/features/room/CinemaArtwork'

const field = fieldClass
type View = 'menu' | 'create' | 'join'

export function LandingPage() {
  const navigate = useNavigate()
  const connect = useAppStore(s => s.connect)
  const connected = useAppStore(s => s.connected)
  const leaveRoom = useAppStore(s => s.leaveRoom)
  const [view, setView] = useState<View>('menu')
  const [entered, setEntered] = useState(false)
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
    const sync = () => setLastRoom(getLastRoom())
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      cancelRoomRequest()
    }
  }, [leaveRoom, connect])

  const switchView = (next: View) => {
    setError('')
    setPassword('')
    setVisiblePassword(false)
    setEntered(true)
    setView(next)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (
      !connected ||
      pending ||
      !normalizeNickname(username) ||
      view === 'menu'
    )
      return
    setPending(true)
    setError('')
    const reply = await (view === 'create'
      ? requestRoom({
          kind: 'create',
          input: { username: normalizeNickname(username), roomName, password },
        })
      : requestRoom({
          kind: 'join',
          input: {
            username: normalizeNickname(username),
            roomId: roomCode,
            password,
          },
        }))
    setPending(false)
    if (reply.success)
      navigate(
        roomPath({
          roomId: reply.roomId,
          sessionId: useAppStore.getState().sessionId,
        }),
      )
    else setError(reply.error || '无法进入房间')
  }

  const creating = view === 'create'
  return (
    <main className={`cinema-home ${!entered ? 'home-enter' : ''}`}>
      <header className="cinema-topbar">
        <Brand />
        <div className="flex items-center gap-3">
          {!connected && <StatusBadge tone="attention">正在连接</StatusBadge>}
          <ThemeControl />
        </div>
      </header>
      <div className="home-split">
        <div className="home-content">
          {view === 'menu' ? (
            <section className="home-intro">
              <h1 className="home-title" lang="en">
                Private
                <br />
                <em>cinema.</em>
              </h1>
              <p className="home-description">
                和朋友同步观看本地影片或{videoSiteNames}视频。
              </p>
              <div className="home-actions">
                <Button variant="primary" onClick={() => switchView('create')}>
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12 5v14M5 12h14"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  创建房间
                </Button>
                <Button onClick={() => switchView('join')}>
                  <span>加入房间</span> <span aria-hidden="true">↗</span>
                </Button>
              </div>
              {lastRoom && (
                <div className="home-resume">
                  <button
                    type="button"
                    onClick={() => navigate(roomPath(lastRoom))}
                    className="text-accent flex flex-1 items-center gap-3 text-left font-semibold"
                  >
                    <RejoinIcon className="h-5 w-5" /> 回到房间{' '}
                    {lastRoom.roomId}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearLastRoom(lastRoom.sessionId)
                      setLastRoom(null)
                    }}
                    aria-label="忘记此房间"
                    className="cinema-button cinema-button--quiet !min-h-9 !px-3 text-xs"
                  >
                    忘记
                  </button>
                </div>
              )}
            </section>
          ) : (
            <section className="home-form border-line bg-panel w-full max-w-md rounded-2xl border p-5 shadow-sm md:p-8">
              <button
                type="button"
                aria-label="返回首页菜单"
                disabled={pending}
                onClick={() => switchView('menu')}
                className="text-muted hover:text-accent mb-3 flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold"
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
                    maxLength={MAX_USERNAME_LEN}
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
                      className={
                        field + ' text-center font-mono tracking-widest'
                      }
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
                        setPassword(
                          e.target.value.replace(/\D/g, '').slice(0, 4),
                        )
                      }
                      placeholder="4 位数字"
                      maxLength={4}
                      className={field + ' pr-12'}
                    />
                    <button
                      type="button"
                      aria-label={visiblePassword ? '隐藏密码' : '显示密码'}
                      onClick={() => setVisiblePassword(v => !v)}
                      className="text-muted absolute inset-y-0 right-1 grid min-w-11 place-items-center rounded-lg"
                    >
                      {visiblePassword ? <EyeOffIcon /> : <EyeIcon />}
                    </button>
                  </div>
                </div>
                <DiagnosticNotice />
                {error && (
                  <p role="alert" className="text-danger text-sm">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={
                    pending || !connected || !normalizeNickname(username)
                  }
                  className="bg-accent text-on-accent hover:bg-accent-hover min-h-12 w-full rounded-xl px-4 font-semibold transition-colors disabled:opacity-50"
                >
                  {pending ? '正在进入…' : creating ? '立即创建' : '加入房间'}
                </button>
              </form>
            </section>
          )}
        </div>
        <CinemaArtwork />
      </div>
      <footer className="home-footer">
        <span>影片仅在设备之间分享</span>
        <span>每间放映室最多 {ROOM_CAPACITY} 人</span>
      </footer>
    </main>
  )
}
