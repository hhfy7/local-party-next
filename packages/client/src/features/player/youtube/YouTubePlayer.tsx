import { MaintenanceNotice } from '@/components/ui/MaintenanceNotice'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { onlineSessionKey } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { handoverSession } from '../videoIdentity'
import { isPrimaryTouch, usePlayerFullscreen } from '../usePlayerFullscreen'
import { Button } from '@/components/ui/CinemaUI'
import { loadPlayer, playerError, type Player } from './api'
import { YouTubePlayback, type PlayerStatus } from './YouTubePlayback'

interface Props {
  videoId: string
  aspectRatio?: number | undefined
  sessionKey: string
  consent: { current: boolean }
  mutedSession: { current: string | null }
}

export default function YouTubePlayer(props: Props) {
  const [attempt, setAttempt] = useState(0)
  return (
    <Embed key={attempt} {...props} retry={() => setAttempt(attempt + 1)} />
  )
}

function reportFailure(key: string) {
  const { media, socket, connected, currentUser } = useAppStore.getState()
  if (
    !connected ||
    !socket?.connected ||
    currentUser?.id !== socket.id ||
    onlineSessionKey(media) !== key
  )
    return
  // The server freezes a failed host at its current projected position.
  socket.emit('online_ready', { revision: media.revision, duration: null })
}

function Embed({
  videoId,
  aspectRatio,
  sessionKey,
  consent,
  mutedSession,
  retry,
}: Props & { retry: () => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const { portrait, landscape, fullscreen, pageFullscreen, toggleFullscreen } =
    usePlayerFullscreen(stage, aspectRatio)
  // Switching fs would recreate the iframe if a mouse connects mid-playback.
  const [touch] = useState(isPrimaryTouch)
  const roomFullscreen = portrait || (landscape && touch)
  const root = useRef<HTMLDivElement>(null)
  const controller = useRef<YouTubePlayback | null>(null)
  const [status, setStatus] = useState<PlayerStatus>()
  const [error, setError] = useState('')
  const [delay, setDelay] = useState<'slow' | 'timeout'>()
  const host = useAppStore(s => s.hostId === s.currentUser?.id)
  const offlineHost = useAppStore(s => s.hostId === '')
  const playing = useAppStore(s => s.media.playback?.state === 'playing')

  useEffect(() => {
    const container = root.current!
    const { hostId } = useAppStore.getState()
    let active = true
    let player: Player | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let visible = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = (entry?.intersectionRatio ?? 0) > 0.5
      },
      { threshold: [0, 0.5, 1] },
    )
    observer.observe(container)
    const close = () => {
      active = false
      clearTimeout(timer)
      observer.disconnect()
      if (controller.current && player)
        mutedSession.current =
          player.isMuted() || player.getVolume() === 0
            ? handoverSession(hostId, sessionKey, useAppStore.getState())
            : null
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
        // A slow iframe may still be downloading the player. Keep the room's
        // timeout signal, but let this same iframe finish without restarting.
        timer = setTimeout(() => {
          setDelay('slow')
          timer = setTimeout(() => {
            reportFailure(sessionKey)
            setDelay('timeout')
          }, 40_000)
        }, 20_000)
        player = new Player(element, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            origin: window.location.origin,
            playsinline: 1,
            autoplay: 0,
            controls: 1,
            fs: roomFullscreen ? 0 : 1,
          },
          events: {
            onReady: ({ target }) => {
              if (!active || controller.current) return
              clearTimeout(timer)
              setDelay(undefined)
              if (mutedSession.current === sessionKey) target.mute()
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
  }, [videoId, sessionKey, consent, roomFullscreen, mutedSession])

  const externalLink = (
    <a
      className="inline-flex min-h-11 shrink-0 items-center underline"
      href={'https://www.youtube.com/watch?v=' + videoId}
      title="在 YouTube 打开，不与房间同步"
      target="_blank"
      rel="noopener noreferrer"
    >
      单独观看
    </a>
  )
  if (error)
    return (
      <div key="error" className="youtube-stage">
        <div className="m-auto flex flex-wrap items-center justify-center gap-3 p-4 text-center">
          <p className="w-full" role="alert">
            {error}
          </p>
          <Button variant="primary" onClick={retry}>
            重试
          </Button>
          {externalLink}
        </div>
      </div>
    )
  const { message, followAction } = playbackNotice(status, host, playing)
  const hideHint =
    (portrait || fullscreen) &&
    (status === 'following' || status === 'unmatched')
  const showNotice =
    delay || (!(offlineHost && status === 'waiting') && !hideHint)
  return (
    <div
      ref={stage}
      className="youtube-stage"
      data-portrait={portrait}
      data-room-fullscreen={roomFullscreen}
      data-page-fullscreen={pageFullscreen}
    >
      {fullscreen && <MaintenanceNotice placement="fullscreen" />}
      <div
        ref={root}
        className="youtube-viewport"
        style={{ '--video-ratio': aspectRatio } as CSSProperties}
      />
      {showNotice && (
        <div className="youtube-actions bg-raised text-muted flex min-h-12 shrink-0 items-center justify-center gap-2 px-2 py-1 text-xs">
          {delay ? (
            <>
              {delay === 'timeout' ? (
                <span role="alert">播放器连接超时，仍在等待</span>
              ) : (
                <span role="status">加载较慢，仍在连接</span>
              )}
              <button
                type="button"
                className="text-action text-ready min-h-11 min-w-11 shrink-0 font-semibold"
                onClick={retry}
              >
                重试
              </button>
              {externalLink}
            </>
          ) : (
            <span role="status">{message}</span>
          )}
          {!host && followAction && (
            <Button
              variant="primary"
              onClick={() => controller.current?.catchUp()}
            >
              {followAction}
            </Button>
          )}
        </div>
      )}
      {roomFullscreen && status && (
        <button
          type="button"
          className="youtube-fullscreen"
          aria-label={fullscreen ? '退出全屏' : '全屏'}
          onClick={toggleFullscreen}
        >
          <ControlIcon name={fullscreen ? 'collapse' : 'fullscreen'} />
        </button>
      )}
    </div>
  )
}

function playbackNotice(
  status: PlayerStatus | undefined,
  host: boolean,
  playing: boolean,
): { message: string; followAction?: string } {
  if (!status) return { message: '正在加载 YouTube 播放器…' }
  if (status === 'offline') return { message: '连接中断' }
  if (status === 'waiting')
    return { message: host || playing ? '缓冲等待' : '等待房主' }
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
    case 'paused':
      return { message: '临时暂停 · 点击播放跟上房主' }
    case 'unsupportedRate':
      return { message: '此设备不支持房主的倍速', followAction: '重试' }
    case 'following':
    case 'unmatched':
      return { message: '正在跟随房主' }
  }
}
