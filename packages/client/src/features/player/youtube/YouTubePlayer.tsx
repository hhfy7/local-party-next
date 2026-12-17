import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { onlineSessionKey } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { ConnectionNotice } from '../PlaybackRecovery'
import { joinedRoom } from '../playback/recovery'
import { Dialog } from '@/components/ui/Dialog'
import { usePlayerFullscreen } from '../usePlayerFullscreen'
import { Button } from '@/components/ui/CinemaUI'
import { loadPlayer, playerError, type Player } from './api'
import { YouTubePlayback, type PlayerStatus } from './YouTubePlayback'

export type YouTubeIssue = { key: string; replace: boolean }

interface Props {
  onIssue?: (value: YouTubeIssue | null) => void
  videoId: string
  aspectRatio?: number | undefined
  sessionKey: string
  consent: { current: boolean }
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
  onIssue,
  videoId,
  aspectRatio,
  sessionKey,
  consent,
  retry,
}: Props & { retry: () => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const portrait = aspectRatio !== undefined && aspectRatio < 1
  const { fullscreen, pageFullscreen, toggleFullscreen } = usePlayerFullscreen(
    stage,
    portrait,
  )
  const root = useRef<HTMLDivElement>(null)
  const controller = useRef<YouTubePlayback | null>(null)
  const [status, setStatus] = useState<PlayerStatus>()
  const [error, setError] = useState<{
    message: string
    permanent: boolean
    unavailable: boolean
  }>()
  const joined = useAppStore(joinedRoom)
  const [delay, setDelay] = useState<'slow' | 'timeout'>()
  const host = useAppStore(s => s.hostId === s.currentUser?.id)
  const playing = useAppStore(s => s.media.playback?.state === 'playing')

  const issue = !!(
    error ||
    delay ||
    status === 'permission' ||
    status === 'blocked' ||
    status === 'unsupportedRate' ||
    status === 'drift'
  )
  useEffect(() => {
    onIssue?.(issue ? { key: sessionKey, replace: !!error?.permanent } : null)
    return () => onIssue?.(null)
  }, [issue, error, sessionKey, onIssue])
  useEffect(() => {
    const container = root.current!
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
      controller.current?.dispose()
      controller.current = null
      player?.destroy()
      player = undefined
      container.replaceChildren()
    }
    const fail = (message: string, code?: number) => {
      if (!active) return
      close()
      reportFailure(sessionKey)
      setError({
        message,
        permanent: code === 2 || code === 100 || code === 101 || code === 150,
        unavailable: code === 2 || code === 100,
      })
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
            // The embedded player's fullscreen can rotate a phone to landscape.
            // For vertical video fullscreen the containing element instead.
            fs: portrait ? 0 : 1,
          },
          events: {
            onReady: ({ target }) => {
              if (!active || controller.current) return
              clearTimeout(timer)
              setDelay(undefined)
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
            onError: ({ data }) => fail(playerError(data), data),
          },
        })
      })
      .catch(() => fail('无法加载 YouTube 播放器，请检查网络或浏览器设置'))
    return close
  }, [videoId, sessionKey, consent, portrait])

  if (error)
    return (
      <div key="error" className="youtube-stage">
        <div className="m-auto flex flex-wrap items-center justify-center gap-3 p-4 text-center">
          {!joined ? (
            <ConnectionNotice />
          ) : (
            <>
              <p className="w-full" role="alert">
                {error.message}
                {error.permanent && (host ? '，请换片' : '，等待房主换片')}
              </p>
              {!error.permanent && (
                <Button variant="primary" onClick={retry}>
                  重试
                </Button>
              )}
              {!error.unavailable && <ExternalWatch videoId={videoId} />}
            </>
          )}
        </div>
      </div>
    )
  const { message, followAction } = playbackNotice(status, host, playing)
  const showNotice =
    !joined ||
    !portrait ||
    delay ||
    (status !== 'following' && status !== 'unmatched')
  return (
    <div
      ref={stage}
      className="youtube-stage"
      data-portrait={portrait}
      data-page-fullscreen={pageFullscreen}
    >
      <div
        ref={root}
        className="youtube-viewport"
        style={{ '--video-ratio': aspectRatio } as CSSProperties}
      />
      {showNotice && (
        <div className="youtube-actions bg-raised text-muted flex min-h-12 shrink-0 items-center justify-center gap-2 px-2 py-1 text-xs">
          {!joined ? (
            <ConnectionNotice />
          ) : delay ? (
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
              <ExternalWatch videoId={videoId} />
            </>
          ) : (
            <span role="status">{message}</span>
          )}
          {joined && !delay && !host && followAction && (
            <Button
              variant="primary"
              onClick={() => controller.current?.catchUp()}
            >
              {followAction}
            </Button>
          )}
        </div>
      )}
      {portrait && status && (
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
    case 'paused':
      return { message: '临时暂停 · 点击播放跟上房主' }
    case 'drift':
      return { message: '暂时没跟上房主', followAction: '重新跟随' }
    case 'unsupportedRate':
      return { message: '此设备不支持房主的倍速', followAction: '重试' }
    case 'following':
    case 'unmatched':
      return { message: '正在跟随房主' }
  }
}

function ExternalWatch({ videoId }: { videoId: string }) {
  const [external, setExternal] = useState(false)
  return (
    <>
      <button
        className="text-action min-h-11 shrink-0"
        onClick={() => setExternal(true)}
      >
        单独观看
      </button>
      {external && (
        <Dialog
          title="要单独观看吗？"
          description="将在新标签页打开 YouTube，播放进度不会与房间同步。"
          onCancel={() => setExternal(false)}
        >
          <div className="mt-4 flex gap-4">
            <Button onClick={() => setExternal(false)}>留在房间</Button>
            <a
              className="inline-flex min-h-11 shrink-0 items-center underline"
              href={'https://www.youtube.com/watch?v=' + videoId}
              onClick={() => setExternal(false)}
              target="_blank"
              rel="noopener noreferrer"
            >
              单独观看
            </a>
          </div>
        </Dialog>
      )}
    </>
  )
}
