import {
  isExternalSite,
  decodeFailure,
  loadFailure,
  versionFailure,
  versionUnverified,
} from '@local-party/shared/videoLinks'
import { needsBrowserFile } from './browserMediaFile'
import {
  attachBrowserFile,
  attachHls,
  releaseManagedMedia,
  hasManagedMedia,
} from './externalPlayback'
import type { StreamStatus } from './playback/StreamRecovery'
import './player.css'
import './controlPlacement.css'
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
          if (!hasManagedMedia(video)) video.load()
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
    const picture =
      (!external && !src.startsWith('blob:')) || hasVideoPicture(video)
    setMissingPicture(!picture && video.readyState >= 3 && !video.error)
    if (picture) setFrame({ ...frame, ready: true })
  }
  const [portrait, setPortrait] = useState(false)
  const updateSize = ({
    currentTarget: video,
  }: React.SyntheticEvent<HTMLVideoElement>) =>
    setPortrait(video.videoWidth > 0 && video.videoHeight > video.videoWidth)
  const { fullscreen, pageFullscreen, toggleFullscreen } = usePlayerFullscreen(
    container,
    portrait,
    mediaRef,
    controlsBelow,
  )
  const [localRate, setLocalRate] = useState(1)
  const series = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source.series : undefined,
  )
  const revision = useAppStore(s => s.media.revision)
  const roomRate = useAppStore(s => s.media.playback?.rate ?? 1)
  const isHost = useAppStore(s => s.currentUser?.id === s.hostId)
  const roomState = useAppStore(s => s.media.playback?.state)
  const offlineHost = useAppStore(s => s.hostId === '')
  const roomPlaying = roomState === 'playing'
  const waiting =
    followState !== 'waiting' || offlineHost
      ? null
      : !isHost && roomState && !roomPlaying
        ? '等待房主'
        : '缓冲等待'
  const pausedAt = useAppStore(s =>
    s.connected &&
    s.media.source?.kind === 'online' &&
    s.media.source.player === 'native' &&
    s.media.playback?.state === 'paused'
      ? s.media.playback.timestamp
      : null,
  )
  const waitingForHost = !isHost && !roomPlaying && followState !== 'paused'
  const [feedback, setFeedback] = useState<{
    label: string
    key: number
  } | null>(null)
  if (frame.src !== src || frame.sessionKey !== sessionKey) {
    // An ownership handover changes the session, not the decoded picture.
    const sameSource = frame.src === src
    setFrame({
      src,
      sessionKey,
      ready: sameSource && frame.ready,
      reveal:
        !sameSource && frame.sessionKey !== sessionKey
          ? 'episode'
          : frame.ready
            ? 'none'
            : frame.reveal,
    })
    setIdle(false)
    setMissingPicture(false)
    setFeedback(null)
  }
  const wakeOnly = useRef(false)
  const feedbackId = useRef(0)
  const pendingPlay = useRef(0)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tap = useRef<{
    zone: Zone
    timer: ReturnType<typeof setTimeout> | undefined
  } | null>(null)
  const cancelTap = useCallback(() => {
    clearTimeout(tap.current?.timer)
    tap.current = null
  }, [])

  // A delayed single tap belongs to the role and video that received it.
  useLayoutEffect(
    () => () => {
      cancelTap()
      pendingPlay.current++
      wakeOnly.current = false
    },
    [src, sessionKey, isHost, cancelTap],
  )

  const external = useAppStore(
    s =>
      s.media.source?.kind === 'online' &&
      isExternalSite(s.media.source.provider.id),
  )
  const hlsEdition = useAppStore(s => {
    const source = s.media.source
    return source?.kind === 'online' &&
      source.player === 'native' &&
      source.provider.id === 'hls'
      ? (source.stream.contentId ?? '')
      : null
  })
  const fileEdition = useAppStore(s => {
    const source = s.media.source
    return source?.kind === 'online' &&
      source.player === 'native' &&
      (source.provider.id === 'mp4' || source.provider.id === 'webm')
      ? source.stream.contentId
      : undefined
  })
  const browserFile = !!fileEdition || (external && needsBrowserFile(src))
  const hls = hlsEdition !== null
  useLayoutEffect(() => {
    const video = mediaRef.current
    if (!video || !src || (hlsEdition === null && !browserFile)) return
    if (browserFile) attachBrowserFile(video, src, fileEdition)
    else attachHls(video, src, hlsEdition ?? undefined)
    return () => releaseManagedMedia(video)
  }, [src, hlsEdition, browserFile, fileEdition])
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
    const wake = (event: Event) => {
      if (
        event.type === 'keydown' ||
        ((event.type === 'pointerdown' || event.type === 'click') &&
          event.target instanceof Element &&
          !event.target.closest('.player-picture'))
      )
        cancelTap()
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
        timer = setTimeout(() => {
          // Touch browsers can leave :hover stuck on a button after a tap.
          if (
            window.matchMedia?.('(hover: hover)').matches &&
            panel.querySelector(
              '.player-controls:hover, .player-notices button:hover',
            )
          )
            return
          setIdle(true)
        }, 3000)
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
    video.addEventListener('play', wake)
    video.addEventListener('pause', wake)
    return () => {
      clearTimeout(timer)
      clearTimeout(feedbackTimer.current)
      video.removeEventListener('ratechange', rateChanged)
      for (const event of interactions) panel.removeEventListener(event, wake)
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
    if (!video) return
    const request = ++pendingPlay.current
    if (video.paused) {
      if (!isHost) {
        if (!waitingForHost) triggerResync()
        return
      }
      try {
        await video.play()
        if (pendingPlay.current === request && !video.paused) flash('▶')
      } catch (error) {
        if (
          pendingPlay.current === request &&
          !(error instanceof DOMException && error.name === 'AbortError')
        )
          toast.error('暂时无法播放，请重试')
      }
    } else {
      video.pause()
      flash('Ⅱ')
    }
  }
  const skip = (seconds: number) => {
    const video = mediaRef.current
    if (!video || !Number.isFinite(video.duration)) return
    video.currentTime = Math.max(
      0,
      Math.min(video.duration, video.currentTime + seconds),
    )
    flash((seconds > 0 ? '+' : '−') + Math.abs(seconds) + ' s')
  }
  const pictureClick = (event: React.MouseEvent<HTMLDivElement>) => {
    container.current?.focus({ preventScroll: true })
    if (wakeOnly.current) {
      wakeOnly.current = false
      return
    }
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientX - left) / width
    const zone: Zone =
      fraction < 0.3 ? 'left' : fraction > 0.7 ? 'right' : 'center'
    if (tap.current) {
      clearTimeout(tap.current.timer)
      if (tap.current.zone === zone) {
        tap.current = null
        if (zone === 'center') void toggleFullscreen()
        else if (isHost) skip(zone === 'right' ? 10 : -10)
        return
      }
    }
    tap.current = {
      zone,
      timer: setTimeout(() => {
        tap.current = null
        void togglePlay()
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
      <video
        ref={captureRef}
        className="h-full w-full object-contain"
        playsInline
        webkit-playsinline="true"
        x5-playsinline="true"
        x5-video-player-type="h5-page"
        preload="auto"
        src={hls || browserFile ? undefined : src || undefined}
        onLoadedMetadata={updateSize}
        onResize={event => {
          updateSize(event)
          checkFrame(event)
        }}
        onEmptied={() => {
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
          wakeOnly.current =
            idle &&
            !!container.current &&
            (hitsControls(container.current, clientX, clientY) ||
              (!!series?.nextTitle && clientY < rect.top + 52))
          picture.style.setProperty('--tap-x', clientX - rect.left + 'px')
          picture.style.setProperty('--tap-y', clientY - rect.top + 'px')
          if (wakeOnly.current) picture.setPointerCapture(event.pointerId)
        }}
        onPointerCancel={() => {
          cancelTap()
          wakeOnly.current = false
        }}
        onClick={pictureClick}
        title={
          isHost
            ? '单击播放或暂停 · 中央双击全屏 · 两侧双击跳过 10 秒'
            : '单击暂停或恢复跟随 · 中央双击全屏'
        }
      >
        {feedback && (
          <span key={feedback.key} className="player-feedback">
            {feedback.label}
          </span>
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
                <span>
                  {streamStatus === 'unverified'
                    ? isHost
                      ? versionUnverified
                      : '无法确认原视频版本，请联系房主重新选片'
                    : streamStatus === 'decode'
                      ? decodeFailure
                      : streamStatus === 'removed'
                        ? isHost
                          ? versionFailure
                          : '原视频已不可用，请联系房主重新选片'
                        : external
                          ? isHost
                            ? loadFailure
                            : '视频加载失败，请重试'
                          : '在线视频加载失败，请检查网络或更换影片'}
                </span>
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
        betweenEpisodes={frame.reveal === 'episode' && !frameReady}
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
