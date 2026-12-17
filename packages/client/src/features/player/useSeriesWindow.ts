import { useEffect, useState, type RefObject } from 'react'
import { seriesCountdown } from '@local-party/shared'

export function occupied() {
  return (
    document.hidden ||
    !!document.querySelector(
      '[data-source-picker],.recommend-warning,dialog[open],[popover="auto"]:popover-open:not(.rate-popup)',
    )
  )
}

export function useSeriesWindow(
  mediaRef: RefObject<HTMLVideoElement | null>,
  host: boolean,
  hasNext: boolean,
) {
  const [seconds, setSeconds] = useState(0)
  const [paused, setPaused] = useState(true)
  const [waiting, setWaiting] = useState(false)
  const [unavailable, setUnavailable] = useState(occupied)
  useEffect(() => {
    const video = mediaRef.current
    if (!video || !hasNext) return
    // Read only the media clock. A timer would keep ticking through stalls.
    const update = (event?: Event) => {
      setPaused(video.paused)
      if (event?.type === 'waiting') setWaiting(true)
      else if (
        video.paused ||
        video.seeking ||
        event?.type === 'playing' ||
        event?.type === 'canplay'
      )
        setWaiting(false)
      setSeconds(
        video.seeking
          ? 0
          : seriesCountdown(
              video.duration,
              video.currentTime,
              video.playbackRate,
            ),
      )
    }
    update()
    const events = [
      'durationchange',
      'timeupdate',
      'seeking',
      'seeked',
      'ratechange',
      'pause',
      'waiting',
      'playing',
      'canplay',
      'ended',
    ]
    for (const name of events) video.addEventListener(name, update)
    return () => {
      for (const name of events) video.removeEventListener(name, update)
    }
  }, [mediaRef, hasNext])
  useEffect(() => {
    if (!host) return
    const update = () => setUnavailable(occupied())
    update()
    // A private picker can open while the media clock is stopped.
    const observer = new MutationObserver(update)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ['open'],
    })
    document.addEventListener('visibilitychange', update)
    document.addEventListener('toggle', update, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
      document.removeEventListener('toggle', update, true)
    }
  }, [host])
  return {
    seconds: hasNext ? seconds : 0,
    paused,
    waiting,
    unavailable: host && unavailable,
  }
}
