import { seascape } from './landscape'
import { landscapeInput, type Contact, limit } from './landscapeInput'

export interface LandscapeState {
  time: number
  contact: Contact
  bearing: number
}

// Only numeric state follows the route. Keep the lamp anchored to the
// tower and steer its beam over the open sea, in the still's coordinates.
export function interactiveLandscape(
  canvas: HTMLCanvasElement,
  previous: LandscapeState | null,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const draw = seascape(ctx)
  const beam = canvas.parentElement?.querySelector<HTMLElement>('.beacon span')
  const input = landscapeInput(previous?.contact)
  const state = {
    time: previous?.time ?? 0,
    contact: input.state,
    bearing: previous?.bearing ?? 0,
  }
  return {
    state,
    steer: input.steer,
    paint(dt: number, held: boolean) {
      state.time += dt
      input.advance(dt, held)
      const { x, y, power } = input.state
      if (beam) {
        const angle = limit(
          Math.atan2(312 - y, Math.max(260, 818 - x)),
          -0.46,
          0.48,
        )
        // Follow the finger directly. After release, let the beam settle
        // more slowly than the glow, even across the route change.
        const follow = input.state.age <= 0.15 ? 1 : 1 - Math.exp(-1.1 * dt)
        state.bearing += (angle * power - state.bearing) * follow
        if (Math.abs(state.bearing) > 0.001)
          beam.style.rotate = state.bearing + 'rad'
        else if (beam.style.rotate) beam.style.removeProperty('rotate')
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      draw(state.time, power)
    },
    stop() {
      beam?.style.removeProperty('rotate')
    },
  }
}
