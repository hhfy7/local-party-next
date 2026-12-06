import { memo, useRef, useEffect, useState, useCallback, type Ref } from 'react'
import type { Subtitle, FollowState } from '@local-party/shared'
import { createSubtitleUrl } from '@/features/subtitle/subtitle'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'

function SubtitleTrack({ subtitle }: { subtitle: Subtitle }) {
  const ref = useRef<HTMLTrackElement>(null)
  useEffect(() => {
    const track = ref.current
    if (!track) return
    const url = createSubtitleUrl(subtitle.content)
    const video = track.parentElement as HTMLVideoElement | null
    track.src = url
    const key = 'lp_subtitles_visible'
    let show = true
    try {
      show = localStorage.getItem(key) !== 'false'
    } catch {
      /* default to visible */
    }
    track.track.mode = show ? 'showing' : 'hidden'
    const remember = () => {
      try {
        localStorage.setItem(key, String(track.track.mode === 'showing'))
      } catch {
        /* optional preference */
      }
    }
    video?.textTracks.addEventListener('change', remember)
    return () => {
      video?.textTracks.removeEventListener('change', remember)
      track.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [subtitle.content])
  return (
    <track
      ref={ref}
      kind="subtitles"
      label={subtitle.name}
      srcLang="zh"
      onError={() => toast.error('字幕无法显示，请检查字幕文件')}
    />
  )
}

interface Props {
  ref: Ref<HTMLVideoElement>
  src: string
  subtitle: Subtitle | null
  onError: React.ReactEventHandler<HTMLVideoElement>
  followState: FollowState
}

export const VideoPlayer = memo(function VideoPlayer({
  ref,
  src,
  subtitle,
  onError,
  followState,
}: Props) {
  const video = useRef<HTMLVideoElement | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const [idle, setIdle] = useState(false)
  const [frameReady, setFrameReady] = useState(false)
  const [localRate, setLocalRate] = useState(1)
  const roomRate = useAppStore(s => s.media.playback?.rate ?? 1)
  const isHost = useAppStore(s => s.currentUser?.id === s.hostId)
  const rate = !isHost && followState === 'following' ? roomRate : localRate
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
  if (!rates.includes(rate)) rates.push(rate)
  const [feedback, setFeedback] = useState<{
    kind: 'play' | 'pause' | 'back' | 'forward'
    id: number
  } | null>(null)
  const feedbackId = useRef(0)
  const pendingPlay = useRef(0)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )

  const captureRef = useCallback(
    (element: HTMLVideoElement | null) => {
      video.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )

  useEffect(() => {
    const player = video.current
    const panel = container.current
    if (!player || !panel) return
    let timer: ReturnType<typeof setTimeout>
    const invalidatePlayback = () => {
      pendingPlay.current++
    }
    const wake = () => {
      clearTimeout(timer)
      setIdle(false)
      if (!player.paused) timer = setTimeout(() => setIdle(true), 3000)
    }
    const rateChanged = () => setLocalRate(player.playbackRate)
    player.addEventListener('ratechange', rateChanged)
    panel.addEventListener('pointermove', wake)
    panel.addEventListener('pointerleave', wake)
    player.addEventListener('play', wake)
    player.addEventListener('pause', wake)
    return () => {
      clearTimeout(timer)
      clearTimeout(feedbackTimer.current)
      invalidatePlayback()
      player.removeEventListener('ratechange', rateChanged)
      panel.removeEventListener('pointermove', wake)
      panel.removeEventListener('pointerleave', wake)
      player.removeEventListener('play', wake)
      player.removeEventListener('pause', wake)
    }
  }, [src])

  const showFeedback = (kind: NonNullable<typeof feedback>['kind']) => {
    clearTimeout(feedbackTimer.current)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setFeedback({ kind, id: ++feedbackId.current })
    feedbackTimer.current = setTimeout(() => setFeedback(null), 350)
  }

  const togglePlayback = async () => {
    const player = video.current
    if (!player) return
    const request = ++pendingPlay.current
    if (player.paused) {
      try {
        await player.play()
        if (pendingPlay.current === request) showFeedback('play')
      } catch {
        if (pendingPlay.current === request) toast.error('暂时无法播放，请重试')
      }
    } else {
      player.pause()
      showFeedback('pause')
    }
  }

  const handleKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing)
      return
    const player = video.current
    if (!player) return
    if (event.key === ' ') {
      event.preventDefault()
      void togglePlayback()
    } else if (
      ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
      Number.isFinite(player.duration)
    ) {
      event.preventDefault()
      const forward = event.key === 'ArrowRight'
      player.currentTime = Math.max(
        0,
        Math.min(player.duration, player.currentTime + (forward ? 5 : -5)),
      )
      showFeedback(forward ? 'forward' : 'back')
    }
  }

  return (
    <div
      ref={container}
      role="region"
      aria-label="视频播放器"
      tabIndex={0}
      onKeyDown={handleKeyboard}
      data-frame-ready={frameReady}
      className={`cinema-player relative h-full w-full overflow-hidden rounded-xl bg-black ${idle ? 'cursor-none' : ''}`}
    >
      <video
        ref={captureRef}
        src={src}
        className="h-full w-full object-contain"
        controls
        playsInline
        controlsList="nodownload"
        preload="metadata"
        onLoadedMetadata={event => {
          event.currentTarget.preload = 'auto'
        }}
        onLoadedData={() => setFrameReady(true)}
        onError={onError}
      >
        {subtitle && <SubtitleTrack key={subtitle.name} subtitle={subtitle} />}
      </video>
      <div className="player-curtain" aria-hidden="true" />
      <label
        className="player-rate"
        title={isHost ? '房间播放速度' : '本地播放速度'}
      >
        <span className="sr-only">播放速度</span>
        <select
          aria-label="播放速度"
          value={rate}
          onChange={event => {
            const value = Number(event.currentTarget.value)
            if (video.current) video.current.playbackRate = value
            setLocalRate(value)
          }}
        >
          {rates
            .sort((a, b) => a - b)
            .map(speed => (
              <option key={speed} value={speed}>
                {Number(speed.toFixed(2))}×
              </option>
            ))}
        </select>
      </label>
      <div
        className="absolute inset-x-0 top-0 z-10 flex h-[70%] cursor-pointer items-center justify-center"
        aria-hidden="true"
        onClick={() => void togglePlayback()}
      >
        {feedback && (
          <div
            key={feedback.id}
            onAnimationEnd={() => setFeedback(null)}
            className="animate-video-ping pointer-events-none rounded-full bg-black/65 px-5 py-4 text-xl font-semibold text-white"
          >
            {feedback.kind === 'play'
              ? '▶'
              : feedback.kind === 'pause'
                ? 'Ⅱ'
                : feedback.kind === 'forward'
                  ? '+5s'
                  : '−5s'}
          </div>
        )}
      </div>
    </div>
  )
})
