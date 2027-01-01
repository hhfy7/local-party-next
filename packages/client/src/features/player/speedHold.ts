import { holdRate, releaseRate } from './playback/heldRate'

// Touch input implicitly captures the pointer. Observe termination even if
// another control captures it or the browser takes over scrolling.
export function watchSpeedHold(
  video: HTMLVideoElement,
  down: PointerEvent,
  right: boolean,
  consume: () => void,
  show: (rate: number | null) => void,
) {
  const base = video.playbackRate
  if (video.paused || video.ended || video.error || base < 0.5 || base > 2)
    return

  const listeners = new AbortController()
  const options = { signal: listeners.signal, capture: true }
  const rate = Math.min(2, Math.max(0.5, base + (right ? 0.5 : -0.25)))
  let active = false
  let timer = setTimeout(() => {
    if (video.paused || video.ended || video.playbackRate !== base)
      return finish()
    active = true
    consume()
    holdRate(video, rate)
    show(rate)
    // Only dismiss the hint after its fade. The hold lasts until release.
    timer = setTimeout(() => show(null), 1200)
  }, 400)

  function finish() {
    if (listeners.signal.aborted) return
    listeners.abort()
    clearTimeout(timer)
    if (active) {
      releaseRate(video)
      show(null)
    }
  }
  function interrupt() {
    if (listeners.signal.aborted) return
    consume()
    finish()
  }
  window.addEventListener(
    'pointermove',
    event => {
      if (active || event.pointerId !== down.pointerId) return
      if (
        Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) >
        10
      )
        interrupt()
    },
    options,
  )
  window.addEventListener(
    'pointerup',
    event => {
      if (event.pointerId === down.pointerId) finish()
    },
    options,
  )
  for (const name of [
    'pointercancel',
    'lostpointercapture',
    'pointerdown',
    'pagehide',
  ])
    window.addEventListener(name, interrupt, options)
  window.addEventListener('blur', interrupt, { signal: listeners.signal })
  document.addEventListener('visibilitychange', interrupt, options)
  for (const name of ['pause', 'ended', 'emptied', 'error', 'waiting'])
    video.addEventListener(name, interrupt, options)
  video.addEventListener(
    'ratechange',
    () => {
      if (video.playbackRate !== (active ? rate : base)) interrupt()
    },
    options,
  )
  return interrupt
}
