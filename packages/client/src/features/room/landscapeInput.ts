import { ease } from './company/brushes'

// Artwork coordinates survive a new crop or a home-to-room transition.
// No DOM references, pointer IDs or gestures in progress cross the route.
function initialInput() {
  return {
    x: 0,
    y: 0,
    toX: 0,
    toY: 0,
    power: 0,
    strength: 0,
    age: 10,
  }
}
export type Contact = ReturnType<typeof initialInput>
export const limit = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(x, max))
const damp = (from: number, to: number, speed: number, dt: number) =>
  from + (to - from) * (1 - Math.exp(-speed * dt))

export function landscapeInput(state = initialInput()) {
  const a = state
  function steer(x: number, y: number, amount: number) {
    if (a.age > 0.45) {
      a.x = x
      a.y = y
    }
    a.toX = x
    a.toY = y
    a.strength = amount
    a.age = 0
  }
  function advance(dt: number, held: boolean) {
    if (!held) a.age += dt
    a.power = damp(
      a.power,
      a.strength * (1 - ease((a.age - 0.12) / 1.25)),
      21,
      dt,
    )
    a.x = damp(a.x, a.toX, 32, dt)
    a.y = damp(a.y, a.toY, 32, dt)
  }
  return { state, steer, advance }
}
