import type { Landscape } from './landscape'
import { ease } from './company/brushes'

interface Trace {
  x: number
  y: number
  dir: number
  age: number
  magnitude: number
}

// Draw the crests and sample the hull against the same drifting ellipse.
export const foreshortening = 0.253
export function wavefront(z: Trace) {
  return { x: z.x - z.age * 12, y: z.y + z.age * 8, r: 11 + z.age * 199 }
}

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
    dir: -1,
    dx: -1,
    trail: [] as Trace[],
  }
}
export type Contact = ReturnType<typeof initialInput>
export const bell = (x: number) => Math.exp(-x * x)
export const limit = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(x, max))
const damp = (from: number, to: number, speed: number, dt: number) =>
  from + (to - from) * (1 - Math.exp(-speed * dt))

export function landscapeInput(scene: Landscape, state = initialInput()) {
  const a = state
  function steer(x: number, y: number, amount: number) {
    if (a.age > 0.45) {
      a.x = x
      a.y = y
      a.dx = -1
    } else if (Math.abs(x - a.toX) > 1.2) a.dx = Math.sign(x - a.toX)
    a.toX = x
    a.toY = y
    a.strength = amount
    a.age = 0
    if (scene !== 'coast' && scene !== 'dune') return
    // A bounded, distance-sampled trail keeps coalesced input and a high
    // polling-rate mouse from piling up a bright line of duplicate crests.
    const last = a.trail[a.trail.length - 1]
    const water = scene === 'coast'
    const ly = water ? limit(y, 312, 487) : y
    if (
      last &&
      last.age <= 0.34 &&
      (last.age <= 0.042 || Math.hypot(x - last.x, ly - last.y) <= 23)
    )
      return
    a.trail.push({
      x,
      y: ly,
      dir: a.dx,
      age: 0,
      magnitude: amount * (water && y < 285 ? 0.48 : 1),
    })
    if (a.trail.length > 12) a.trail.shift()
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
    a.dir = damp(a.dir, a.dx, 9, dt)
    for (const z of a.trail) z.age += dt
    while (a.trail[0] && a.trail[0].age > 1.48) a.trail.shift()
  }
  function tide(x: number, y: number) {
    let sum = 0
    for (const z of a.trail) {
      const wave = wavefront(z)
      const d = Math.hypot(x - wave.x, (y - wave.y) / foreshortening)
      const delta = (wave.r - d) / 32
      if (delta < -1.5) continue
      sum +=
        z.magnitude *
        ease(delta + 1.5) *
        bell(delta / 2) *
        Math.cos(delta * 2) *
        Math.exp(-z.age * 1.35)
    }
    return Math.tanh(sum * 1.45)
  }
  function breeze(x: number) {
    const distance = (x - a.x) * a.dir
    return a.dir * a.power * (0.18 + 0.82 * bell((distance - 37) / 147))
  }
  return { state, steer, advance, tide, breeze }
}
