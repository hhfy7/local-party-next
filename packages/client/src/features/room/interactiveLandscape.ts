import { createLandscape, type Weather } from './landscape'
import { landscapeInput, type Contact, limit } from './landscapeInput'
import { brushes, seed } from './company/brushes'

const { sin, cos, exp, hypot } = Math
export interface LandscapeState {
  sky: Weather
  contact: Contact
}

// The atmosphere, gesture and occupants paint in order on one transparent
// canvas. Only the bare numeric state follows the picture across the route.
export function interactiveLandscape(
  canvas: HTMLCanvasElement,
  previous: LandscapeState | null,
) {
  const sky = createLandscape(canvas, previous?.sky ?? null)
  if (!sky) return null
  const air = sky.weather
  const input = landscapeInput(previous?.contact)
  const contact = input.state
  const { ctx, glow, dot } = brushes(canvas.getContext('2d')!)
  function eclipse(a: Contact, t: number) {
    const dx = (a.x - 632) * 0.033 * a.power,
      dy = (a.y - 314) * 0.022 * a.power
    ctx.save()
    for (let i = 0; i < 56; i++) {
      const z = 0.25 + 0.75 * seed(i + 66)
      const x = seed(i + 220) * 1200 - dx * z,
        y = seed(i + 94) * 373 - dy * z
      if (hypot(x - 632, y - 314) < 253) continue
      ctx.globalAlpha = (0.27 + 0.24 * cos(i + t)) * (0.42 + a.power * z)
      dot(x, y, z + 0.38, z + 0.38, '#c7e0ff')
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'lighter'
    const x = 632 + 242 * cos(air.edgeAngle),
      y = 314 + 242 * sin(air.edgeAngle)
    glow(x, y, 154, 4, '#fcc080', 0.65 * a.power)
    glow(x, y, 72, 65, '#ffa753', 0.52 * a.power)
    glow(
      835 + dx,
      472 + dy,
      187,
      46,
      '#ff9853',
      0.35 * a.power * (0.68 + air.angle),
    )
    ctx.restore()
  }

  return {
    state: { sky: air, contact },
    steer(x: number, y: number, amount: number) {
      input.steer(x, y, amount)
      sky.steer(amount * 0.92)
    },
    paint(dt: number, held: boolean) {
      input.advance(dt, held)
      // The contact already eases toward the finger. A second target
      // would pull the highlight toward a stale bearing on the first tap.
      air.angle = limit(
        (contact.y - 234) / 315 + (contact.x - 780) / 1520,
        -0.62,
        0.42,
      )
      air.edgeAngle +=
        (air.angle - air.edgeAngle) * contact.power * (1 - exp(-dt * 20))
      if (held) air.age = 0
      sky.paint(dt)
      eclipse(contact, air.time)
    },
  }
}
