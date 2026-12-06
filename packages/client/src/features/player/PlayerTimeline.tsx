import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from 'react'
import { formatDuration } from '@local-party/shared'

export function PlayerTimeline({
  mediaRef,
}: {
  mediaRef: RefObject<HTMLVideoElement | null>
}) {
  const [clock, setClock] = useState({ time: 0, duration: 0 })
  const [preview, setPreview] = useState<number | null>(null)
  const pointer = useRef<number | null>(null)
  useEffect(() => {
    const video = mediaRef.current
    if (!video) return
    const update = () =>
      setClock({
        time: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      })
    update()
    const events = ['durationchange', 'timeupdate', 'seeked']
    for (const name of events) video.addEventListener(name, update)
    return () => {
      for (const name of events) video.removeEventListener(name, update)
    }
  }, [mediaRef])

  const position = (event: PointerEvent<HTMLInputElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    return (
      Math.max(0, Math.min(1, (event.clientX - left) / width)) * clock.duration
    )
  }
  const cancel = () => {
    pointer.current = null
    setPreview(null)
  }
  const time = preview ?? clock.time
  const seek = (target: number) => {
    const video = mediaRef.current
    if (!video) return
    video.currentTime = Math.max(0, Math.min(clock.duration, target))
    setClock(current => ({ ...current, time: video.currentTime }))
  }

  return (
    <div
      className="player-timeline"
      style={
        {
          '--progress':
            (clock.duration ? (100 * time) / clock.duration : 0) + '%',
        } as CSSProperties
      }
    >
      <div className="player-rail">
        <input
          type="range"
          aria-label="播放进度"
          aria-valuetext={
            formatDuration(time) + ' / ' + formatDuration(clock.duration)
          }
          min={0}
          max={clock.duration}
          step="any"
          disabled={!clock.duration}
          value={time}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            event.currentTarget.setPointerCapture(event.pointerId)
            pointer.current = event.pointerId
            setPreview(position(event))
          }}
          onPointerMove={event => {
            if (pointer.current === event.pointerId) setPreview(position(event))
          }}
          onPointerUp={event => {
            if (pointer.current !== event.pointerId) return
            seek(position(event))
            cancel()
          }}
          onLostPointerCapture={cancel}
          onPointerCancel={cancel}
          onChange={event => {
            if (pointer.current === null)
              seek(event.currentTarget.valueAsNumber)
          }}
          onKeyDown={event => {
            if (pointer.current !== null) {
              if (event.key === 'Escape') {
                event.stopPropagation()
                cancel()
              }
              return
            }
            const video = mediaRef.current
            if (!video) return
            const keys: Record<string, number> = {
              ArrowLeft: video.currentTime - 5,
              ArrowRight: video.currentTime + 5,
              ArrowDown: video.currentTime - 5,
              ArrowUp: video.currentTime + 5,
              Home: 0,
              End: clock.duration,
            }
            if (typeof keys[event.key] === 'number') {
              event.preventDefault()
              seek(keys[event.key])
            }
          }}
        />
        {preview !== null && (
          <span className="player-scrub-time" aria-hidden="true">
            {formatDuration(preview)}
          </span>
        )}
      </div>
      <span className="player-clock" aria-hidden="true">
        {formatDuration(clock.time)} <i>/</i> {formatDuration(clock.duration)}
      </span>
    </div>
  )
}
