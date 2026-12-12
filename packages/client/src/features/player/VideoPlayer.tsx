import type { StreamStatus } from './playback/StreamRecovery'
import './player.css'
import { memo, useCallback, useEffect, useRef, useState, type Ref } from 'react'
import type { Subtitle, FollowState } from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { PlayerControls } from './PlayerControls'
import { SubtitleTrack } from './SubtitleTrack'

interface Props {
  ref: Ref<HTMLVideoElement>
  src: string
  subtitle: Subtitle | null
  streamStatus: StreamStatus
  retryStream: () => void
  onError?: React.ReactEventHandler<HTMLVideoElement>
  followState: FollowState
  triggerResync: () => void
}
type AppleVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }
type Zone = 'left' | 'center' | 'right'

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
  const checkFrame = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!frameReady && event.currentTarget.readyState >= 2) setFrameReady(true)
  }
  const [fullscreen, setFullscreen] = useState(false)
  const [localRate, setLocalRate] = useState(1)
  const roomRate = useAppStore(s => s.media.playback?.rate ?? 1)
  const isHost = useAppStore(s => s.currentUser?.id === s.hostId)
  const roomPlaying = useAppStore(s => s.media.playback?.state === 'playing')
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
    const wake = () => {
      clearTimeout(timer)
      setIdle(false)
      if (!video.paused) timer = setTimeout(() => setIdle(true), 3000)
    }
    const changed = () => setFullscreen(document.fullscreenElement === panel)
    const rateChanged = () => setLocalRate(video.playbackRate)
    const invalidatePlay = () => {
      pendingPlay.current++
    }
    document.addEventListener('fullscreenchange', changed)
    video.addEventListener('ratechange', rateChanged)
    for (const event of ['pointermove', 'pointerdown', 'keydown'])
      panel.addEventListener(event, wake)
    video.addEventListener('play', wake)
    video.addEventListener('pause', wake)
    return () => {
      clearTimeout(timer)
      clearTimeout(feedbackTimer.current)
      clearTimeout(tap.current?.timer)
      tap.current = null
      invalidatePlay()
      document.removeEventListener('fullscreenchange', changed)
      video.removeEventListener('ratechange', rateChanged)
      for (const event of ['pointermove', 'pointerdown', 'keydown'])
        panel.removeEventListener(event, wake)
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
  const toggleFullscreen = async () => {
    const video = mediaRef.current
    const panel = container.current
    if (!panel || !video) return
    try {
      if (document.fullscreenElement === panel) await document.exitFullscreen()
      else if (panel.requestFullscreen && document.fullscreenEnabled)
        await panel.requestFullscreen()
      else if ((video as AppleVideo).webkitEnterFullscreen)
        (video as AppleVideo).webkitEnterFullscreen!()
      else toast.error('当前浏览器无法进入全屏')
    } catch {
      toast.error('当前无法切换全屏')
    }
  }
  const pictureClick = (event: React.MouseEvent<HTMLDivElement>) => {
    container.current?.focus({ preventScroll: true })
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
        onEmptied={() => setFrameReady(false)}
        onLoadedData={() => setFrameReady(true)}
        onPlaying={checkFrame}
        onSeeked={checkFrame}
        onCanPlay={checkFrame}
        onTimeUpdate={frameReady ? undefined : checkFrame}
        onError={onError}
      >
        {subtitle && <SubtitleTrack key={subtitle.name} subtitle={subtitle} />}
      </video>
      <div className="player-curtain" aria-hidden="true" />
      <div
        className="player-picture"
        aria-hidden="true"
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
      {streamStatus && (
        <div
          role="status"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 p-3 text-center text-sm text-white"
        >
          {streamStatus === 'refreshing' ? (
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
