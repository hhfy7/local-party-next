import type { RefObject } from 'react'
import type { Landscape, Weather } from './landscape'

// Keep one clock for this image. Input adjusts the same light or air current
// even if the user moves faster than the drawing rate.
export function landscapeMotion(
  art: HTMLElement,
  canvas: HTMLCanvasElement,
  scene: Landscape,
  progress: RefObject<Weather | null>,
) {
  let raf = 0
  let idle: number | undefined
  let previous = 0
  let stopped = false
  let painter: ReturnType<typeof import('./landscape').createLandscape>
  let pending: [number, number, number] | undefined
  function draw(now: number) {
    if (!painter || stopped) return
    if (!previous || now - previous >= 32) {
      painter.paint(previous ? Math.min(0.08, (now - previous) / 1000) : 0)
      previous = now
    }
    raf = requestAnimationFrame(draw)
  }
  function rest() {
    cancelAnimationFrame(raf)
    raf = previous = 0
    art.dataset.resting = ''
  }
  function wake() {
    art.removeAttribute('data-resting')
    if (painter && !raf) raf = requestAnimationFrame(draw)
    window.clearTimeout(idle)
    idle = window.setTimeout(rest, 16000)
  }
  // Daylight and static mode never need the procedural textures.
  if (typeof Path2D !== 'undefined') {
    void import('./landscape')
      .then(({ createLandscape }) => {
        if (stopped) return
        painter = createLandscape(canvas, scene, progress.current)
        if (!painter) return
        progress.current = painter.weather
        if (pending) painter.steer(...pending)
        pending = undefined
        wake()
      })
      .catch(() => {
        // Even if the optional chunk or canvas is unavailable, leave the
        // original still and all room actions available.
        if (!stopped) rest()
      })
  }
  return {
    move(x: number, y: number, amount: number) {
      const point: [number, number, number] = [
        x * canvas.width,
        y * canvas.height,
        amount,
      ]
      if (!painter) {
        pending = point
        return
      }
      painter.steer(...point)
      wake()
    },
    stop() {
      stopped = true
      window.clearTimeout(idle)
      cancelAnimationFrame(raf)
    },
  }
}
