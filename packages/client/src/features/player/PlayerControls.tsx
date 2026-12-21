import { useEffect, useState, type RefObject, type ComponentProps } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { ChoiceMenu } from '@/components/ui/Choices'
import { PlayerTimeline } from './PlayerTimeline'
import toast from 'react-hot-toast'

type Props = {
  betweenEpisodes: boolean
  playerRef: RefObject<HTMLDivElement | null>
  mediaRef: RefObject<HTMLVideoElement | null>
  rate: number
  isHost: boolean
  waitingForHost: boolean
  fullscreen: boolean
  onTogglePlay: () => void
  status: string
  onSkip: (seconds: number) => void
  onFullscreen: () => void
}
function Tool({
  icon,
  label,
  pressed,
  disabled,
  onClick,
  className,
}: {
  icon: ComponentProps<typeof ControlIcon>['name']
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <ControlIcon name={icon} />
      {(icon === 'back' || icon === 'forward') && (
        <small aria-hidden="true">10</small>
      )}
    </button>
  )
}

function captionTrack(video: HTMLVideoElement | null) {
  if (!video) return
  return (
    video.querySelector<HTMLTrackElement>('track[kind="subtitles"]')?.track ??
    Array.from(video.textTracks).find(
      t => t.kind === 'subtitles' || t.kind === 'captions',
    )
  )
}

function toggleCaptions(track?: TextTrack) {
  if (track) track.mode = track.mode === 'showing' ? 'hidden' : 'showing'
}

export function PlayerControls({
  betweenEpisodes,
  playerRef,
  mediaRef,
  rate,
  isHost,
  waitingForHost,
  fullscreen,
  onTogglePlay,
  status,
  onSkip,
  onFullscreen,
}: Props) {
  const [paused, setPaused] = useState(true)
  const [volume, setVolume] = useState(1)
  const [captions, setCaptions] = useState<boolean | null>(null)
  const [canCast, setCanCast] = useState(false)
  useEffect(() => {
    const video = mediaRef.current
    if (!video) return
    const playback = () => setPaused(video.paused)
    const sound = () => setVolume(video.muted ? 0 : video.volume)
    const tracks = video.textTracks
    const subtitle = () => {
      const track = captionTrack(video)
      setCaptions(track ? track.mode === 'showing' : null)
    }
    playback()
    sound()
    subtitle()
    // Loading another source on this video can reset paused without a pause event.
    const playbackEvents = ['play', 'pause', 'ended', 'emptied']
    for (const name of playbackEvents) video.addEventListener(name, playback)
    video.addEventListener('volumechange', sound)
    for (const name of ['addtrack', 'removetrack', 'change'])
      tracks.addEventListener(name, subtitle)
    const remote = video.remote
    let active = true
    let watch: number | undefined
    if (remote)
      void remote
        .watchAvailability(available => {
          if (active) setCanCast(available)
        })
        .then(async id => {
          if (active) watch = id
          else await remote.cancelWatchAvailability(id)
        })
        .catch(() => {})
    return () => {
      active = false
      if (watch !== undefined)
        void remote.cancelWatchAvailability(watch).catch(() => {})
      for (const name of playbackEvents)
        video.removeEventListener(name, playback)
      video.removeEventListener('volumechange', sound)
      for (const name of ['addtrack', 'removetrack', 'change'])
        tracks.removeEventListener(name, subtitle)
    }
  }, [mediaRef])

  const rates = [...new Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, rate])].sort(
    (a, b) => a - b,
  )
  return (
    <>
      {paused && !waitingForHost && (
        <span className="player-play-mark" aria-hidden="true">
          <ControlIcon name="play" />
        </span>
      )}
      <div className="player-controls" role="group" aria-label="播放控制">
        <PlayerTimeline
          betweenEpisodes={betweenEpisodes}
          playerRef={playerRef}
          mediaRef={mediaRef}
          canSeek={isHost}
        />
        <div className="player-tools">
          <Tool
            className="player-primary"
            icon={paused ? 'play' : 'pause'}
            label={paused ? (waitingForHost ? '等待房主播放' : '播放') : '暂停'}
            disabled={paused && waitingForHost}
            onClick={onTogglePlay}
          />
          {isHost && (
            <>
              <Tool
                className="player-skip"
                icon="back"
                label="后退 10 秒"
                onClick={() => onSkip(-10)}
              />
              <Tool
                className="player-skip"
                icon="forward"
                label="前进 10 秒"
                onClick={() => onSkip(10)}
              />
            </>
          )}
          <Tool
            className="player-primary"
            icon={volume ? 'volume' : 'muted'}
            label={volume ? '静音' : '取消静音'}
            onClick={() => {
              const video = mediaRef.current
              if (!video) return
              if (!video.volume && !volume) video.volume = 1
              video.muted = !!volume
            }}
          />
          <input
            className="player-volume"
            type="range"
            aria-label="音量"
            min="0"
            max="1"
            step="0.05"
            value={volume}
            onChange={event => {
              const video = mediaRef.current
              if (!video) return
              video.volume = event.currentTarget.valueAsNumber
              video.muted = false
            }}
          />
          <span className="player-spacer" />
          <span className="player-status">{status}</span>
          {isHost ? (
            <ChoiceMenu
              label="播放速度"
              speed
              value={String(rate)}
              options={rates.map(speed => ({
                value: String(speed),
                label: Number(speed.toFixed(2)) + '×',
              }))}
              onChange={value => {
                const video = mediaRef.current
                if (video) video.playbackRate = Number(value)
              }}
            />
          ) : (
            rate !== 1 && (
              <span className="player-rate-label px-1 text-xs">{rate}×</span>
            )
          )}
          {captions !== null && (
            <Tool
              className="player-captions"
              icon="captions"
              label="显示字幕"
              pressed={captions}
              onClick={() => toggleCaptions(captionTrack(mediaRef.current))}
            />
          )}
          {document.pictureInPictureEnabled && (
            <Tool
              className="player-output"
              icon="pip"
              label="画中画"
              onClick={() => {
                const video = mediaRef.current
                if (!video) return
                const action = document.pictureInPictureElement
                  ? document.exitPictureInPicture()
                  : video.requestPictureInPicture()
                void action.catch(() => toast.error('当前无法切换画中画'))
              }}
            />
          )}
          {canCast && (
            <Tool
              className="player-output"
              icon="cast"
              label="投屏"
              onClick={() => {
                void mediaRef.current?.remote.prompt().catch(() => {})
              }}
            />
          )}
          <Tool
            className="player-primary"
            icon={fullscreen ? 'collapse' : 'fullscreen'}
            label={fullscreen ? '退出全屏' : '全屏'}
            onClick={onFullscreen}
          />
        </div>
      </div>
    </>
  )
}
