import type { RefObject } from 'react'
import type { Landscape } from './landscape'
import type {
  LandscapeState,
  interactiveLandscape,
} from './interactiveLandscape'
import type { Audience } from './useArrivals'
import { companyMotion } from './companyMotion'
import type { DrawCompany } from './company/brushes'

// One clock for both weather and company. A membership change never resets
// the current breeze, its pointer target, or an arrival already in progress.
export function landscapeMotion(
  art: HTMLElement,
  canvas: HTMLCanvasElement,
  scene: Landscape,
  progress: RefObject<LandscapeState | null>,
  moving: boolean,
  entry: boolean,
) {
  let raf = 0
  let idle: number | undefined
  let previous = 0
  let stopped = false
  let painter: ReturnType<typeof interactiveLandscape> | undefined
  let held = false
  let pending: [number, number, number] | undefined
  const company = companyMotion(scene, 0)
  let people: DrawCompany | undefined
  let previousAudience: Audience | undefined
  const ctx = typeof Path2D === 'undefined' ? null : canvas.getContext('2d')
  function paint(dt: number) {
    if (!ctx) return
    if (people) company.advance(dt)
    if (painter) painter.paint(dt, held, company.seats[1]!.progress)
    else ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (people) {
      ctx.save()
      people(painter?.state.sky.time ?? 0, company.seats)
      ctx.restore()
    }
  }
  function draw(now: number) {
    if (stopped) return
    const active = held || (painter?.state.contact.age ?? Infinity) < 1.5
    if (!previous || now - previous >= (active ? 15 : 32)) {
      paint(
        previous
          ? Math.min(0.08, (now - previous) / 1000)
          : active
            ? 1 / 60
            : 0,
      )
      previous = now
    }
    raf = requestAnimationFrame(draw)
  }
  function rest() {
    cancelAnimationFrame(raf)
    raf = previous = 0
    // Even a throttled tab must stop on the confirmed composition.
    if (people && company.settle()) paint(0)
    art.dataset.resting = ''
  }
  function wake() {
    if (!painter && !people) return
    if (!moving) {
      paint(0)
      return
    }
    art.removeAttribute('data-resting')
    if (!raf) raf = requestAnimationFrame(draw)
    window.clearTimeout(idle)
    idle = window.setTimeout(rest, 16000)
  }
  // Keep optional layers independent. Static rooms only paint their current
  // composition on a change. The home page never requests the room artwork.
  if (ctx) {
    if (!entry)
      void import('./company/paint')
        .then(({ companyPaint }) => {
          if (stopped) return
          people = companyPaint(ctx, scene, {
            tide: (x, y) => painter?.tide(x, y) ?? 0,
            breeze: x => painter?.breeze(x) ?? 0,
          })
          wake()
        })
        .catch(() => {
          /* The still and selection controls remain available. */
        })
    if (moving)
      void import('./interactiveLandscape')
        .then(({ interactiveLandscape }) => {
          if (stopped) return
          painter = interactiveLandscape(canvas, scene, progress.current)
          if (!painter) return
          progress.current = painter.state
          if (pending) painter.steer(...pending)
          pending = undefined
          wake()
        })
        .catch(() => {
          if (!stopped && !people) rest()
        })
  }
  return {
    update(count: number, arrivals: Audience['arrivals']) {
      const before = previousAudience
      previousAudience = { count, arrivals }
      if (count === before?.count) return
      const fresh = arrivals.length > 0 && arrivals !== before?.arrivals
      company.change(
        count,
        moving && !!before && (count < before.count || fresh),
      )
      wake()
    },
    hold(active: boolean) {
      held = active
      if (!active) wake()
    },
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
