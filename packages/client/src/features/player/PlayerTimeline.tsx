import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from 'react'
import { formatDuration } from '@local-party/shared'

import { ShareMarkers } from './ShareMarkers'

export function PlayerTimeline({
  betweenEpisodes = false,
  playerRef,
  mediaRef,
  canSeek,
}: {
  betweenEpisodes?: boolean
  canSeek: boolean
  playerRef: RefObject<HTMLDivElement | null>
  mediaRef: RefObject<HTMLVideoElement | null>
}) {
  const [clock, setClock] = useState({ time: 0, duration: 0 })
  const [preview, setPreview] = useState<number | null>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const pointer = useRef<number | null>(null)
  // Keep the old frame and its clock together. Never seek the new file
  // using the previous duration while waiting for the decoder.
  useLayoutEffect(() => {
    if (betweenEpisodes) return
    const video = mediaRef.current
    if (!video) return
    const update = () =>
      setClock({
        time: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
      })
    update()
    const events = ['durationchange', 'timeupdate', 'seeked', 'emptied']
    for (const name of events) video.addEventListener(name, update)
    return () => {
      for (const name of events) video.removeEventListener(name, update)
    }
  }, [mediaRef, betweenEpisodes])

  const position = (event: PointerEvent<HTMLInputElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    return (
      Math.max(0, Math.min(1, (event.clientX - left) / width)) * clock.duration
    )
  }
  const cancel = useCallback(() => {
    pointer.current = null
    setPreview(null)
  }, [])
  const cancelPointer = (event: PointerEvent<HTMLInputElement>) => {
    if (pointer.current === event.pointerId) cancel()
  }
  const seek = useCallback(
    (target: number) => {
      const video = mediaRef.current
      if (!video || !Number.isFinite(video.duration)) return
      const time = Math.max(0, Math.min(video.duration, target))
      if (video.currentTime !== time) video.currentTime = time
      setClock(current => ({ ...current, time }))
    },
    [mediaRef],
  )

  useEffect(() => {
    if (!canSeek || betweenEpisodes) return
    const player = playerRef.current
    const slider = sliderRef.current
    const video = mediaRef.current
    if (!player || !slider || !video) return
    const held = new Set<string>()
    let target = 0
    const reset = () => {
      held.clear()
      cancel()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.target !== player && event.target !== slider) return
      if (event.key === 'Escape' && (held.size || pointer.current !== null)) {
        event.preventDefault()
        event.stopPropagation()
        reset()
        return
      }
      if (
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !Number.isFinite(video.duration)
      )
        return
      const base = held.size ? target : video.currentTime
      let next: number
      switch (event.key) {
        case 'ArrowLeft':
          next = base - 5
          break
        case 'ArrowRight':
          next = base + 5
          break
        default:
          if (event.target !== slider) return
          if (event.key === 'ArrowDown') next = base - 5
          else if (event.key === 'ArrowUp') next = base + 5
          else if (event.key === 'Home') next = 0
          else if (event.key === 'End') next = video.duration
          else return
      }
      event.preventDefault()
      if (pointer.current !== null || (event.repeat && !held.has(event.key)))
        return
      target = Math.max(0, Math.min(video.duration, next))
      held.add(event.key)
      setPreview(target)
    }
    const keyUp = (event: KeyboardEvent) => {
      if (!held.delete(event.key) || held.size) return
      seek(target)
      setPreview(null)
    }
    const listeners = new AbortController()
    const { signal } = listeners
    // Pointer events own the drag. Otherwise the range keeps emitting input
    // on each touchmove even after Escape, focus loss or a source change.
    slider.addEventListener('touchstart', event => event.preventDefault(), {
      passive: false,
      signal,
    })
    player.addEventListener('keydown', keyDown, { signal })
    player.addEventListener('keyup', keyUp, { signal })
    player.addEventListener('focusout', reset, { signal })
    // Consecutive episodes and refreshed URLs reuse the same media element.
    // A held key or a late pointerup belongs to the old timeline.
    video.addEventListener('emptied', reset, { signal })
    player.addEventListener(
      'pointerdown',
      () => {
        if (held.size) reset()
      },
      { signal, capture: true },
    )
    window.addEventListener('blur', reset, { signal })
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) reset()
      },
      { signal },
    )
    return () => {
      listeners.abort()
      reset()
    }
  }, [playerRef, mediaRef, seek, cancel, canSeek, betweenEpisodes])

  const time = preview ?? clock.time
  return (
    <div
      className="player-timeline"
      data-preview={preview !== null}
      style={
        {
          '--progress':
            (clock.duration ? (100 * time) / clock.duration : 0) + '%',
        } as CSSProperties
      }
    >
      <div className="player-rail">
        {canSeek ? (
          <input
            ref={sliderRef}
            type="range"
            aria-label="播放进度"
            aria-valuetext={
              formatDuration(time) + ' / ' + formatDuration(clock.duration)
            }
            min={0}
            max={clock.duration}
            step="any"
            disabled={betweenEpisodes || !clock.duration}
            value={time}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return
              event.preventDefault()
              // Mouse, touch and pen can each have a primary pointer.
              if (pointer.current !== null) return
              event.currentTarget.focus({ preventScroll: true })
              event.currentTarget.setPointerCapture(event.pointerId)
              pointer.current = event.pointerId
              setPreview(position(event))
            }}
            onPointerMove={event => {
              if (pointer.current === event.pointerId)
                setPreview(position(event))
            }}
            onPointerUp={event => {
              if (pointer.current !== event.pointerId) return
              seek(position(event))
              cancel()
            }}
            onLostPointerCapture={cancelPointer}
            onPointerCancel={cancelPointer}
            // Touch drags already commit on pointerup. Listen for native
            // input only, since a trailing change would seek a second time.
            onInput={event => {
              if (pointer.current === null)
                seek(event.currentTarget.valueAsNumber)
            }}
          />
        ) : (
          <div
            role="progressbar"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={clock.duration || undefined}
            aria-valuenow={clock.duration ? clock.time : undefined}
            aria-valuetext={
              formatDuration(clock.time) +
              ' / ' +
              formatDuration(clock.duration)
            }
          />
        )}
        <ShareMarkers duration={clock.duration} />
        {preview !== null && (
          <span className="player-scrub-time" aria-hidden="true">
            {formatDuration(preview)}
          </span>
        )}
      </div>
      <span className="player-clock" aria-hidden="true">
        {formatDuration(time)} <i>/</i> {formatDuration(clock.duration)}
      </span>
    </div>
  )
}
