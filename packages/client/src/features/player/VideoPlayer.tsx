import { MaintenanceNotice } from '@/components/ui/MaintenanceNotice'
import type { StreamStatus } from './playback/StreamRecovery'
import './player.css'
import './control-placement.css'
import { watchSpeedHold } from './speedHold'
import { useControlsBelow } from './controlPlacement'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import {
  formatDuration,
  type Subtitle,
  type FollowState,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { SeriesBanner } from './SeriesBanner'
import { usePlayerFullscreen } from './usePlayerFullscreen'
import { PlayerCurtain } from './PlayerCurtain'
import { PlayerControls } from './PlayerControls'
import { SubtitleTrack } from './SubtitleTrack'
import { hasVideoPicture } from './localMedia'

interface Props {
  ref: Ref<HTMLVideoElement>
  src: string
  sessionKey: string
  notice: ReactNode
  subtitle: Subtitle | null
  streamStatus: StreamStatus
  retryStream: () => void
  onError?: React.ReactEventHandler<HTMLVideoElement> | undefined
  followState: FollowState
  triggerResync: () => void
}
type Zone = 'left' | 'center' | 'right'

// The gradient and the gaps between share markers can cover the center of
// a phone's picture. Only the two control rows and individual markers wake it.
function hitsControls(player: HTMLElement, x: number, y: number) {
  for (const row of player.querySelectorAll(
    '.player-timeline, .player-tools',
  )) {
    const rect = row.getBoundingClientRect()
    if (rect.height && y >= rect.top) return true
  }
  for (const marker of player.querySelectorAll('.share-markers button')) {
    const { left, top, right, bottom } = marker.getBoundingClientRect()
    if (x >= left && x < right && y >= top && y < bottom) return true
  }
  return false
}

function PausedFramePrompt({
  videoRef,
  position,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>
  position: number
}) {
  const [phase, setPhase] = useState<'waiting' | 'prompt' | 'loading'>(
    'waiting',
  )
  useEffect(() => {
    const video = videoRef.current
    if (!video || phase === 'prompt') return
    // Give an active download more time than a deferred preload.
    const prompt = () => setPhase('prompt')
    const idle = setTimeout(() => {
      if (video.networkState !== HTMLMediaElement.NETWORK_LOADING) prompt()
    }, 3000)
    const timeout = setTimeout(prompt, 15000)
    return () => {
      clearTimeout(idle)
      clearTimeout(timeout)
    }
  }, [videoRef, phase])

  if (phase === 'waiting') return null
  return (
    <div className="playback-notice paused-frame-prompt">
      <span role="status" className="tabular-nums">
        房主已暂停 · {formatDuration(position)}
      </span>
      <button
        disabled={phase === 'loading'}
        onClick={() => {
          const video = videoRef.current
          if (!video || video.error || !video.paused || video.readyState >= 2)
            return
          setPhase('loading')
          video.load()
        }}
      >
        {phase === 'prompt' ? '点击加载画面' : '正在加载画面…'}
      </button>
    </div>
  )
}

export const VideoPlayer = memo(function VideoPlayer({
  ref,
  src,
  sessionKey,
  notice,
  subtitle,
  onError,
  streamStatus,
  retryStream,
  followState,
  triggerResync,
}: Props) {
  const mediaRef = useRef<HTMLVideoElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const controlsBelow = useControlsBelow()
  const [inactive, setIdle] = useState(false)
  const idle = inactive && !controlsBelow
  // A run keeps its video element, even as its session (episode) or just
  // its signed URL changes. Only the very first decoded picture opens the curtain.
  const [frame, setFrame] = useState({
    src,
    sessionKey,
    ready: false,
    reveal: 'opening',
  })
  const frameReady = frame.ready
  const [missingPicture, setMissingPicture] = useState(false)
  const checkFrame = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget
    if (frameReady || (video.readyState < 2 && event.type !== 'loadeddata'))
      return
    const picture = !src.startsWith('blob:') || hasVideoPicture(video)
    setMissingPicture(!picture && video.readyState >= 3 && !video.error)
    if (picture) setFrame({ ...frame, ready: true })
  }
  const [aspectRatio, setAspectRatio] = useState<number>()
  const updateSize = ({
    currentTarget: video,
  }: React.SyntheticEvent<HTMLVideoElement>) =>
    setAspectRatio(
      hasVideoPicture(video) ? video.videoWidth / video.videoHeight : undefined,
    )
  const { portrait, fullscreen, pageFullscreen, toggleFullscreen } =
    usePlayerFullscreen(container, aspectRatio, mediaRef, controlsBelow)
  const [localRate, setLocalRate] = useState(1)
  const series = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source.series : undefined,
  )
  const revision = useAppStore(s => s.media.revision)
  const roomRate = useAppStore(s => s.media.playback?.rate ?? 1)
  const isHost = useAppStore(s => s.currentUser?.id === s.hostId)
  const roomState = useAppStore(s => s.media.playback?.state)
  const offlineHost = useAppStore(s => s.hostId === '')
  const connected = useAppStore(s => s.connected)
  const roomPlaying = roomState === 'playing'
  const detail = useAppStore(s => s.currentUser?.followDetail?.kind)
  const waiting =
    followState !== 'waiting' || offlineHost
      ? null
      : !isHost &&
          detail !== 'buffering' &&
          (detail === 'waitingForHost' || (roomState && !roomPlaying))
        ? '等待房主'
        : '缓冲等待'
  const preloading = useAppStore(
    s =>
      s.media.source?.kind === 'online' &&
      s.media.source.player === 'native' &&
      s.media.playback?.kind === 'restore' &&
      s.media.playback.state === 'paused' &&
      s.media.playback.timestamp === 0 &&
      s.currentUser?.matchedRevision === s.media.revision &&
      s.currentUser.playbackStatus === 'loading',
  )
  const pausedAt = useAppStore(s =>
    s.connected &&
    s.media.source?.kind === 'online' &&
    s.media.source.player === 'native' &&
    s.media.playback?.state === 'paused'
      ? s.media.playback.timestamp
      : null,
  )
  const waitingForHost = !isHost && !roomPlaying && followState !== 'paused'
  const betweenEpisodes = frame.reveal === 'episode' && !frameReady
  const suspended = !!streamStatus
  const [feedback, setFeedback] = useState<{
    label: string
    key: number
  } | null>(null)
  if (frame.src !== src || frame.sessionKey !== sessionKey) {
    // An ownership handover changes the session, not the decoded picture.
    const sameSource = frame.src === src
    const nextEpisode = !sameSource && frame.sessionKey !== sessionKey
    if (nextEpisode) setAspectRatio(undefined)
    setFrame({
      src,
      sessionKey,
      ready: sameSource && frame.ready,
      reveal: nextEpisode ? 'episode' : frame.ready ? 'none' : frame.reveal,
    })
    setIdle(false)
    setMissingPicture(false)
    setFeedback(null)
  }
  // A click can arrive as a MouseEvent even for a finger. Capture the input
  // and visibility before the panel wakes on click.
  const press = useRef<{
    touch: boolean
    idle: boolean
    wakeOnly: boolean
  } | null>(null)
  const [heldRate, setHeldRate] = useState<number | null>(null)
  const stopHold = useRef<(() => void) | undefined>(undefined)
  const consumed = useRef(false)
  const feedbackId = useRef(0)
  const pendingPlay = useRef(0)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tap = useRef<{
    zone: Zone
    touch: boolean
    timer: ReturnType<typeof setTimeout> | undefined
  } | null>(null)
  const cancelTap = useCallback(() => {
    clearTimeout(tap.current?.timer)
    tap.current = null
  }, [])

  const canHold = isHost && connected && !suspended && !betweenEpisodes
  useLayoutEffect(
    () => () => {
      stopHold.current?.()
      stopHold.current = undefined
    },
    [src, sessionKey, revision, canHold],
  )

  // A delayed single tap belongs to the role and video that received it.
  useLayoutEffect(
    () => () => {
      cancelTap()
      pendingPlay.current++
      press.current = null
    },
    [src, sessionKey, isHost, suspended, waitingForHost, cancelTap],
  )

  const captureRef = useCallback(
    (element: HTMLVideoElement | null) => {
      mediaRef.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )

  useLayoutEffect(() => {
    const video = mediaRef.current
    const panel = container.current
    if (!video || !panel) return
    let timer: ReturnType<typeof setTimeout>
    let touch = window.matchMedia?.('(pointer: coarse)').matches
    const wake = (event: Event) => {
      if (
        event.type === 'click' &&
        consumed.current &&
        event.target instanceof Element &&
        event.target.closest('.player-picture')
      )
        return
      if (
        event.type === 'play' ||
        event.type === 'pause' ||
        event.type === 'emptied' ||
        event.type === 'keydown' ||
        ((event.type === 'pointerdown' || event.type === 'click') &&
          event.target instanceof Element &&
          !event.target.closest('.player-picture'))
      )
        cancelTap()
      if ('pointerType' in event && event.pointerType)
        touch = event.pointerType === 'touch'
      // On touch screens the browser hit-tests again for the synthetic mouse
      // events after pointerup. Keep hidden controls inert until click.
      if (
        event.type.startsWith('pointer') &&
        (event as PointerEvent).pointerType !== 'mouse' &&
        panel.dataset.idle === 'true'
      )
        return
      clearTimeout(timer)
      setIdle(false)
      if (!video.paused)
        timer = setTimeout(
          () => {
            // Touch browsers can leave :hover stuck on a button after a tap.
            if (
              !touch &&
              window.matchMedia?.('(hover: hover)').matches &&
              panel.querySelector(
                '.player-controls:hover, .player-notices button:hover',
              )
            )
              return
            setIdle(true)
          },
          touch ? 2000 : 3000,
        )
    }
    const rateChanged = () => setLocalRate(video.playbackRate)
    video.addEventListener('ratechange', rateChanged)
    const interactions = [
      'pointermove',
      'pointerdown',
      'pointerleave',
      'click',
      'keydown',
    ]
    for (const event of interactions) panel.addEventListener(event, wake)
    // A delayed single tap must never toggle a new frame or play in the background.
    window.addEventListener('blur', cancelTap)
    document.addEventListener('visibilitychange', cancelTap)
    video.addEventListener('emptied', wake)
    video.addEventListener('play', wake)
    video.addEventListener('pause', wake)
    return () => {
      clearTimeout(timer)
      clearTimeout(feedbackTimer.current)
      video.removeEventListener('ratechange', rateChanged)
      for (const event of interactions) panel.removeEventListener(event, wake)
      window.removeEventListener('blur', cancelTap)
      document.removeEventListener('visibilitychange', cancelTap)
      video.removeEventListener('emptied', wake)
      video.removeEventListener('play', wake)
      video.removeEventListener('pause', wake)
    }
  }, [src, sessionKey, cancelTap])

  const flash = (label: string) => {
    clearTimeout(feedbackTimer.current)
    setFeedback({ label, key: ++feedbackId.current })
    feedbackTimer.current = setTimeout(() => setFeedback(null), 440)
  }
  const togglePlay = async () => {
    const video = mediaRef.current
    if (!video || suspended) return
    clearTimeout(feedbackTimer.current)
    setFeedback(null)
    const request = ++pendingPlay.current
    if (video.paused) {
      if (!isHost) {
        if (!waitingForHost) triggerResync()
        return
      }
      try {
        await video.play()
      } catch (error) {
        if (
          pendingPlay.current === request &&
          !(error instanceof DOMException && error.name === 'AbortError')
        )
          toast.error('暂时无法播放，请重试')
      }
    } else {
      video.pause()
    }
  }
  const skip = (seconds: number) => {
    const video = mediaRef.current
    if (
      !video ||
      suspended ||
      betweenEpisodes ||
      !Number.isFinite(video.duration)
    )
      return
    video.currentTime = Math.max(
      0,
      Math.min(video.duration, video.currentTime + seconds),
    )
    flash((seconds > 0 ? '+' : '−') + Math.abs(seconds) + ' s')
  }
  const pictureClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (consumed.current) {
      consumed.current = false
      press.current = null
      return
    }
    container.current?.focus({ preventScroll: true })
    const down = press.current
    press.current = null
    if (down?.wakeOnly) {
      cancelTap()
      return
    }
    const touch =
      down?.touch ??
      ('pointerType' in event.nativeEvent &&
        event.nativeEvent.pointerType === 'touch')
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX - left) / width
    const zone: Zone =
      fraction < 0.3 ? 'left' : fraction > 0.7 ? 'right' : 'center'
    if (tap.current) {
      clearTimeout(tap.current.timer)
      if (tap.current.zone === zone && tap.current.touch === touch) {
        tap.current = null
        if (zone === 'center') {
          if (touch) void togglePlay()
          else void toggleFullscreen()
        } else if (isHost) skip(zone === 'right' ? 10 : -10)
        return
      }
    }
    tap.current = {
      zone,
      touch,
      timer: setTimeout(() => {
        tap.current = null
        // The panel already revealed hidden controls on click.
        if (!touch) void togglePlay()
        else if (!(down?.idle ?? idle)) setIdle(true)
      }, 300),
    }
  }

  return (
    <div
      ref={container}
      role="region"
      aria-label="视频播放器"
      tabIndex={0}
      aria-keyshortcuts={isHost ? 'Space ArrowLeft ArrowRight F' : 'Space F'}
      onKeyDown={event => {
        if (
          event.target !== event.currentTarget ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return
        switch (event.key.toLowerCase()) {
          case ' ':
            event.preventDefault()
            if (!event.repeat) void togglePlay()
            break
          case 'f':
            event.preventDefault()
            if (!event.repeat) void toggleFullscreen()
            break
        }
      }}
      data-portrait={portrait}
      data-page-fullscreen={pageFullscreen}
      data-reveal={frame.reveal}
      data-frame-ready={frameReady}
      data-idle={idle}
      data-controls-below={controlsBelow}
      className="cinema-player relative h-full w-full overflow-hidden rounded-xl bg-black"
    >
      {fullscreen && <MaintenanceNotice placement="fullscreen" />}
      <video
        ref={captureRef}
        className="h-full w-full object-contain"
        playsInline
        webkit-playsinline="true"
        x5-playsinline="true"
        x5-video-player-type="h5-page"
        preload="auto"
        src={src || undefined}
        onLoadedMetadata={updateSize}
        onResize={event => {
          updateSize(event)
          checkFrame(event)
        }}
        onEmptied={event => {
          // Renewing a signed URL also fires emptied on the same movie.
          if (!event.currentTarget.getAttribute('src'))
            setAspectRatio(undefined)
          setFrame(previous =>
            previous.ready
              ? {
                  ...previous,
                  ready: false,
                  reveal: 'none',
                }
              : previous,
          )
          setMissingPicture(false)
        }}
        onLoadedData={checkFrame}
        onPlaying={checkFrame}
        onSeeked={checkFrame}
        onCanPlay={checkFrame}
        onTimeUpdate={frameReady ? undefined : checkFrame}
        onError={event => {
          setMissingPicture(false)
          onError?.(event)
        }}
      >
        {subtitle && <SubtitleTrack key={subtitle.name} subtitle={subtitle} />}
      </video>
      <PlayerCurtain
        video={mediaRef}
        session={sessionKey}
        source={src}
        ready={frameReady}
      />
      <div
        className="player-picture"
        aria-hidden="true"
        onPointerDown={event => {
          if (event.isPrimary || event.pointerType !== 'touch')
            consumed.current = false
          // A second contact within 300ms belongs to the same gesture, even
          // if the browser delivers the click later. A cancelled or suppressed
          // click must not carry over to a third contact.
          const first = tap.current
          if (first) {
            if (
              first.timer === undefined ||
              !event.isPrimary ||
              event.button !== 0
            )
              cancelTap()
            else {
              clearTimeout(first.timer)
              first.timer = undefined
            }
          }
          const picture = event.currentTarget
          const rect = picture.getBoundingClientRect()
          const { clientX, clientY } = event
          const wakeOnly =
            idle &&
            !!container.current &&
            (hitsControls(container.current, clientX, clientY) ||
              (!!series?.nextTitle && clientY < rect.top + 52))
          press.current = {
            touch: event.pointerType === 'touch',
            idle,
            wakeOnly,
          }
          picture.style.setProperty('--tap-x', clientX - rect.left + 'px')
          picture.style.setProperty('--tap-y', clientY - rect.top + 'px')
          if (wakeOnly) picture.setPointerCapture(event.pointerId)
          else if (
            canHold &&
            event.isPrimary &&
            event.pointerType === 'touch' &&
            event.button === 0 &&
            mediaRef.current
          ) {
            stopHold.current = watchSpeedHold(
              mediaRef.current,
              event.nativeEvent,
              clientX >= rect.left + rect.width / 2,
              () => {
                consumed.current = true
                cancelTap()
              },
              setHeldRate,
            )
          }
        }}
        onPointerCancel={() => {
          cancelTap()
          press.current = null
        }}
        onContextMenu={event => {
          if (consumed.current) event.preventDefault()
        }}
        onClick={pictureClick}
        title={
          isHost
            ? '触屏单点收放控件，中央双击播放或暂停 · 鼠标单击播放或暂停，中央双击全屏 · 两侧双击跳过 10 秒 · 触屏长按左半边减速、右半边加速，松手恢复'
            : '触屏单点收放控件，中央双击暂停或恢复跟随 · 鼠标单击暂停或恢复跟随，中央双击全屏'
        }
      >
        {heldRate !== null ? (
          <span className="player-hold-rate">
            {Number(heldRate.toFixed(2))}× · 松手恢复
          </span>
        ) : (
          feedback && (
            <span key={feedback.key} className="player-feedback">
              {feedback.label}
            </span>
          )
        )}
      </div>
      <div className="player-notices">
        {streamStatus ? (
          <div role="status" className="playback-notice">
            {streamStatus === 'offline' ? (
              '等待网络连接，恢复后将自动重试…'
            ) : streamStatus === 'refreshing' ? (
              '正在重新获取播放地址…'
            ) : (
              <>
                <span>在线视频加载失败，请检查网络或更换影片</span>
                <button onClick={retryStream}>重试</button>
              </>
            )}
          </div>
        ) : followState === 'offline' ? (
          <span role="status" className="playback-notice">
            连接中断
          </span>
        ) : followState === 'blocked' && (series || fullscreen) ? (
          <div role="status" className="playback-notice">
            <span>{isHost ? '等待你继续播放' : '等待播放授权'}</span>
            {fullscreen && (
              <button onClick={triggerResync}>
                {isHost ? '点一下继续播放' : '点击播放并追赶'}
              </button>
            )}
          </div>
        ) : preloading && frameReady && followState === 'following' ? (
          <span role="status" className="playback-notice">
            {isHost ? '正在预缓冲，可直接播放' : '正在预缓冲'}
          </span>
        ) : !isHost && followState === 'paused' ? (
          <span role="status" className="playback-notice">
            临时暂停 · 点击播放跟上房主
          </span>
        ) : null}
        {notice}
        {missingPicture && (
          <span role="status" className="playback-notice">
            浏览器没有读到视频画面。请换用支持该编码的浏览器，或将视频转为 H.264
            格式后重新打开。
          </span>
        )}
        {!isHost &&
          followState === 'following' &&
          !frameReady &&
          !streamStatus &&
          pausedAt !== null && (
            <PausedFramePrompt
              key={sessionKey}
              videoRef={mediaRef}
              position={pausedAt}
            />
          )}
        {!streamStatus &&
          (series ? (
            <SeriesBanner
              key={revision}
              mediaRef={mediaRef}
              revision={revision}
              host={isHost}
              series={series}
              visible={!idle}
              ready={frameReady}
              followState={followState}
              waiting={waiting}
            />
          ) : (
            waiting && (
              <span role="status" className="playback-notice">
                {waiting}
              </span>
            )
          ))}
      </div>
      <PlayerControls
        suspended={suspended}
        betweenEpisodes={betweenEpisodes}
        playerRef={container}
        mediaRef={mediaRef}
        rate={isHost ? localRate : roomRate}
        isHost={isHost}
        waitingForHost={waitingForHost}
        fullscreen={fullscreen}
        onTogglePlay={togglePlay}
        status={
          isHost
            ? '由你控制播放'
            : followState === 'following'
              ? '跟随房主'
              : ''
        }
        onSkip={skip}
        onFullscreen={toggleFullscreen}
      />
    </div>
  )
})
