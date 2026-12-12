import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { onlineSessionKey } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { Button } from '@/components/ui/CinemaUI'
import { loadPlayer, playerError, type Player } from './api'
import { YouTubePlayback, type PlayerStatus } from './YouTubePlayback'

interface Props {
  videoId: string
  sessionKey: string
  consent: { current: boolean }
}

export default function YouTubePlayer(props: Props) {
  const [attempt, setAttempt] = useState(0)
  const location = useLocation()
  // Remove the invitation credential before loading a third-party script.
  const params = new URLSearchParams(location.search)
  if (params.has('token')) {
    params.delete('token')
    return <Navigate replace to={{ ...location, search: params.toString() }} />
  }
  return (
    <Embed key={attempt} {...props} retry={() => setAttempt(attempt + 1)} />
  )
}

function reportFailure(key: string) {
  const { media, socket, connected, currentUser, hostId } =
    useAppStore.getState()
  if (
    !connected ||
    !socket?.connected ||
    currentUser?.id !== socket.id ||
    onlineSessionKey(media) !== key
  )
    return
  const { revision, playback } = media
  socket.emit('online_ready', { revision, duration: null })
  if (hostId === socket.id && playback?.state === 'playing')
    socket.emit('playback_command', {
      revision,
      kind: 'waiting',
      state: 'waiting',
      rate: playback.rate,
      timestamp: playback.timestamp,
    })
}

function Embed({
  videoId,
  sessionKey,
  consent,
  retry,
}: Props & { retry: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const controller = useRef<YouTubePlayback | null>(null)
  const [status, setStatus] = useState<PlayerStatus>()
  const [error, setError] = useState('')
  const host = useAppStore(s => s.hostId === s.currentUser?.id)
  const playing = useAppStore(s => s.media.playback?.state === 'playing')

  useEffect(() => {
    const container = root.current!
    let active = true
    let player: Player | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let visible = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.intersectionRatio > 0.5
      },
      { threshold: [0, 0.5, 1] },
    )
    observer.observe(container)
    const close = () => {
      active = false
      clearTimeout(timer)
      observer.disconnect()
      controller.current?.dispose()
      controller.current = null
      player?.destroy()
      player = undefined
      container.replaceChildren()
    }
    const fail = (message: string) => {
      if (!active) return
      close()
      reportFailure(sessionKey)
      setError(message)
    }
    const sample = () =>
      queueMicrotask(() => {
        if (active) controller.current?.sample()
      })
    void loadPlayer()
      .then(Player => {
        if (!active) return
        const element = document.createElement('div')
        container.replaceChildren(element)
        timer = setTimeout(
          () => fail('YouTube 播放器连接超时，请检查网络'),
          20000,
        )
        player = new Player(element, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            origin: window.location.origin,
            playsinline: 1,
            autoplay: 0,
            controls: 1,
          },
          events: {
            onReady: ({ target }) => {
              if (!active || controller.current) return
              clearTimeout(timer)
              controller.current = new YouTubePlayback(
                target,
                sessionKey,
                videoId,
                consent,
                setStatus,
                fail,
                () => visible && !document.hidden,
              )
              controller.current.start()
            },
            onStateChange: sample,
            onPlaybackRateChange: sample,
            onAutoplayBlocked: () => {
              if (active) controller.current?.blocked()
            },
            onError: ({ data }) => fail(playerError(data)),
          },
        })
      })
      .catch(() => fail('无法加载 YouTube 播放器，请检查网络或浏览器设置'))
    return close
  }, [videoId, sessionKey, consent])

  if (error)
    return (
      <div className="m-auto flex flex-wrap items-center justify-center gap-3 p-4 text-center">
        <p className="w-full" role="alert">
          {error}
        </p>
        <Button variant="primary" onClick={retry}>
          重试
        </Button>
        <a
          className="underline"
          href={'https://www.youtube.com/watch?v=' + videoId}
          target="_blank"
          rel="noopener noreferrer"
        >
          在 YouTube 打开
        </a>
      </div>
    )
  const { message, followAction } = playbackNotice(status, host, playing)
  return (
    <>
      <div ref={root} className="youtube-viewport" />
      <div className="bg-raised text-muted flex min-h-12 shrink-0 items-center justify-center gap-3 px-2 py-1 text-xs">
        <span role="status">{message}</span>
        {!host && followAction && (
          <Button
            variant="primary"
            onClick={() => controller.current?.catchUp()}
          >
            {followAction}
          </Button>
        )}
      </div>
    </>
  )
}

function playbackNotice(
  status: PlayerStatus | undefined,
  host: boolean,
  playing: boolean,
): { message: string; followAction?: string } {
  if (!status) return { message: '正在连接 YouTube…' }
  if (status === 'offline') return { message: '连接中断' }
  if (status === 'waiting') return { message: '缓冲等待' }
  if (host) return { message: '房主控制 · 在播放器内播放或拖动进度' }
  switch (status) {
    case 'permission':
      return {
        message: '跟随房主播放和跳转',
        followAction: playing ? '播放并追赶' : '开启跟随',
      }
    case 'blocked':
      return {
        message: '需要手动播放',
        followAction: playing ? '点击播放并追赶' : '开启跟随',
      }
    case 'local':
      return { message: '本地观看', followAction: '追赶房主' }
    case 'unsupportedRate':
      return { message: '此设备不支持房主的倍速', followAction: '追赶房主' }
    default:
      return { message: '正在跟随房主' }
  }
}
