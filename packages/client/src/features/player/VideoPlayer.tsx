import type { StreamStatus } from './playback/StreamRecovery'
import './player.css'
import { memo, useCallback, useEffect, useRef, useState, type Ref } from 'react'
import {
  formatDuration,
  type Subtitle,
  type FollowState,
} from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { SeriesBanner } from './SeriesBanner'
import { usePlayerFullscreen } from './usePlayerFullscreen'
import { PlayerControls } from './PlayerControls'
import { SubtitleTrack } from './SubtitleTrack'
import { hasVideoPicture } from './localMedia'

interface Props {
  ref: Ref<HTMLVideoElement>
  src: string
  subtitle: Subtitle | null
  streamStatus: StreamStatus
  retryStream: () => void
  onError?: React.ReactEventHandler<HTMLVideoElement> | undefined
  followState: FollowState
  triggerResync: () => void
}
type Zone = 'left' | 'center' | 'right'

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
    <div className="paused-frame-prompt pointer-events-none absolute inset-0 bottom-12 z-10 flex flex-col items-center justify-center gap-2 text-center text-sm text-white">
      <span role="status" className="tabular-nums">
        房主已暂停 · {formatDuration(position)}
      </span>
      <button
        className="pointer-events-auto rounded-full bg-white px-5 py-3 font-medium text-black disabled:opacity-60"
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
  subtitle,
  onError,
  streamStatus,
  retryStream,
  followState,
  triggerResync,
}: Props) {
  const mediaRef = useRef<HTMLVideoElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const [idle, setIdle] = useState(false)
  const [frameReady, setFrameReady] = useState(false)
  const [missingPicture, setMissingPicture] = useState(false)
  const checkFrame = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget
    if (frameReady || (video.readyState < 2 && event.type !== 'loadeddata'))
      return
    const picture = !src.startsWith('blob:') || hasVideoPicture(video)
    setMissingPicture(!picture && video.readyState >= 3 && !video.error)
    if (picture) setFrameReady(true)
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
  )
  const [localRate, setLocalRate] = useState(1)
  const series = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source.series : undefined,
  )
  const revision = useAppStore(s => s.media.revision)
  const roomRate = useAppStore(s => s.media.playback?.rate ?? 1)
  const isHost = useAppStore(s => s.currentUser?.id === s.hostId)
  const roomPlaying = useAppStore(s => s.media.playback?.state === 'playing')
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
  const feedbackId = useRef(0)
  const pendingPlay = useRef(0)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tap = useRef<{
    zone: Zone
    timer: ReturnType<typeof setTimeout>
  } | null>(null)

  const captureRef = useCallback(
    (element: HTMLVideoElement | null) => {
      mediaRef.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )

  useEffect(() => {
    const video = mediaRef.current
    const panel = container.current
    if (!video || !panel) return
    let timer: ReturnType<typeof setTimeout>
    const wake = (event: Event) => {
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
              '.player-controls:hover, .series-banner button:hover',
            )
          )
            return
          setIdle(true)
        }, 3000)
    }
    const rateChanged = () => setLocalRate(video.playbackRate)
    const invalidatePlay = () => {
      pendingPlay.current++
    }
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
      clearTimeout(tap.current?.timer)
      tap.current = null
      invalidatePlay()
      video.removeEventListener('ratechange', rateChanged)
      for (const event of interactions) panel.removeEventListener(event, wake)
      video.removeEventListener('play', wake)
      video.removeEventListener('pause', wake)
    }
  }, [src])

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
        if (pendingPlay.current === request) flash('▶')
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
  const wakeOnly = useRef(false)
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
            void togglePlay()
            break
          case 'f':
            event.preventDefault()
            if (!event.repeat) void toggleFullscreen()
            break
        }
      }}
      data-portrait={portrait}
      data-page-fullscreen={pageFullscreen}
      data-frame-ready={frameReady}
      data-idle={idle}
      className="cinema-player relative h-full w-full overflow-hidden rounded-xl bg-black"
    >
      <video
        ref={captureRef}
        src={src}
        className="h-full w-full object-contain"
        playsInline
        webkit-playsinline="true"
        x5-playsinline="true"
        x5-video-player-type="h5-page"
        preload="auto"
        onLoadedMetadata={updateSize}
        onResize={event => {
          updateSize(event)
          checkFrame(event)
        }}
        onEmptied={() => {
          setFrameReady(false)
          setMissingPicture(false)
          setPortrait(false)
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
      <div className="player-curtain" aria-hidden="true" />
      {missingPicture && (
        <span role="status" className="playback-notice pointer-events-none">
          浏览器没有读到视频画面。请换用支持该编码的浏览器，或将视频转为 H.264
          格式后重新打开。
        </span>
      )}
      <div
        className="player-picture"
        aria-hidden="true"
        onPointerDown={event => {
          const controls =
            idle && container.current?.querySelector('.player-controls')
          wakeOnly.current =
            !!controls &&
            (event.clientY >= controls.getBoundingClientRect().top ||
              (!!series?.nextTitle &&
                event.clientY <
                  event.currentTarget.getBoundingClientRect().top + 52))
          if (wakeOnly.current)
            event.currentTarget.setPointerCapture(event.pointerId)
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
      {!isHost && followState === 'paused' && !streamStatus && (
        <span role="status" className="playback-notice pointer-events-none">
          临时暂停 · 点击播放跟上房主
        </span>
      )}
      {!isHost &&
        followState === 'following' &&
        !frameReady &&
        !streamStatus &&
        pausedAt !== null && (
          <PausedFramePrompt videoRef={mediaRef} position={pausedAt} />
        )}
      {series && !streamStatus && (
        <SeriesBanner
          key={revision}
          mediaRef={mediaRef}
          revision={revision}
          host={isHost}
          series={series}
          visible={!idle}
          ready={frameReady}
          followState={followState}
          fullscreen={fullscreen}
          resume={triggerResync}
        />
      )}
      {streamStatus && (
        <div
          role="status"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 p-3 text-center text-sm text-white"
        >
          {streamStatus === 'offline' ? (
            '等待网络连接，恢复后将自动重试…'
          ) : streamStatus === 'refreshing' ? (
            '正在重新获取播放地址…'
          ) : (
            <>
              在线视频加载失败，请检查网络或更换影片
              <button
                className="rounded-full bg-white px-5 py-2 text-black"
                onClick={retryStream}
              >
                重试
              </button>
            </>
          )}
        </div>
      )}
      <PlayerControls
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
