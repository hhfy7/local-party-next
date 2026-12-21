import { createLandscape, type Landscape, type Weather } from './landscape'
import {
  landscapeInput,
  wavefront,
  foreshortening,
  type Contact,
  bell,
  limit,
} from './landscapeInput'
import { brushes, ease, seed } from './company/brushes'

const { sin, cos, exp, PI, hypot, max } = Math
export interface LandscapeState {
  sky: Weather
  contact: Contact
}

// The atmosphere, gesture and occupants paint in order on one transparent
// canvas. Only the bare numeric state follows the picture across the route.
export function interactiveLandscape(
  canvas: HTMLCanvasElement,
  scene: Landscape,
  previous: LandscapeState | null,
) {
  const sky = createLandscape(canvas, scene, previous?.sky ?? null)
  if (!sky) return null
  const air = sky.weather
  const input = landscapeInput(
    scene,
    previous?.sky.scene === scene ? previous.contact : undefined,
  )
  const contact = input.state
  const { ctx, glow, dot, line } = brushes(canvas.getContext('2d')!)
  const waterClip = new Path2D(
    'M0 447L169 398L340 354L457 358L371 325L341 303L583 300L639 292H1024V512H0Z',
  )
  // On a small screen the light should peek out from either side of a thumb.
  function valley(a: Contact, p: number) {
    const x = a.x,
      y = limit(a.y, 224, 353)
    clearFog(x, y, a.power)
    clearFog(759, 284, ease(p / 0.29) * 0.85)
    const k = a.power
    if (k > 0.001) {
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      glow(x, y, 160, 61, '#fff2bb', 0.52 * k)
      ctx.translate(x, y)
      ctx.rotate(0.38)
      glow(7, -46, 85, 167, '#ffdc93', 0.31 * k)
      ctx.restore()
      ctx.save()
      ctx.translate(x, 344)
      ctx.rotate(-0.15)
      glow(0, 0, 116, 55, '#ffe18b', 0.31 * k)
      ctx.restore()
    }
  }
  function clearFog(x: number, y: number, strength: number) {
    if (strength < 0.005) return
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    ctx.translate(x, y)
    ctx.scale(1, 0.56)
    const fade = ctx.createRadialGradient(0, 0, 12, 0, 0, 163)
    fade.addColorStop(0, 'white')
    fade.addColorStop(1, '#ffffff00')
    ctx.fillStyle = fade
    ctx.globalAlpha = strength
    ctx.fillRect(-165, -165, 330, 330)
    ctx.restore()
  }
  function ripples(a: Contact) {
    if (a.power < 0.001 && !a.trail.length) return
    ctx.save()
    ctx.clip(waterClip)
    ctx.lineCap = 'round'
    const u = limit(a.y, 315, 476)
    glow(a.x, u, 142, 23, '#ffd88d', 0.48 * a.power)
    for (const z of a.trail) {
      const age = z.age
      const strength = z.magnitude * exp(-2.3 * age)
      if (strength < 0.024) continue
      const { x, y, r } = wavefront(z)
      // Oblique, broken crescents. Only the crests facing the sun catch light.
      for (let i = 0; i < 23; i++) {
        const noise = seed(i + 77 + Math.floor(z.x))
        const angle = 2 * PI * noise
        const px = x + cos(angle) * r
        const py =
          y + sin(angle) * r * foreshortening + sin(1.7 * i + age * 6) * 1.3
        const length = (2 + 9 * seed(i + 6)) * (1 + age * 0.5)
        const sun = bell((px - 712) / 154)
        ctx.globalAlpha =
          strength *
          (0.38 + 0.52 * sun) *
          (0.54 + 0.46 * sin(age * 16 + noise * 31) ** 2)
        line(px, py + 2, px + length, py + 1.8, '#543d35', 1)
        glow(
          px + length * 0.45,
          py,
          length * 1.2,
          2.4,
          '#ffe5a8',
          ctx.globalAlpha * 0.9,
        )
        line(
          px,
          py,
          px + length,
          py + noise * 1.6 - 0.8,
          '#ffe4ac',
          0.77 + noise * 0.44,
        )
      }
      ctx.globalAlpha = 1
      glow(x, y, r + 26, 10 + 14 * age, '#ffb347', strength * 0.34)
    }
    ctx.restore()
  }
  // Each gust reuses the same grains. Their birth positions, lift and
  // flight times stay fixed while the wind determines the direction.
  const grains = Array.from({ length: scene === 'dune' ? 42 : 0 }, (_, i) => ({
    duration: 0.55 + seed(i + 701) * 0.72,
    start: (seed(i) - 0.5) * 80,
    drift: seed(i + 11),
    offset: seed(97 + i) * 10 - 4,
    lift: 10 + seed(i + 49) * 44,
    length: 1 + 3.5 * seed(i + 70),
    width: 0.5 + seed(i + 56) * 0.86,
  }))
  function sand(a: Contact) {
    if (a.power < 0.001 && !a.trail.length) return
    ctx.save()
    const ridge = (x: number) =>
      x < 520 ? 214 - (x - 520) * 0.25 : 214 - (x - 520) * 0.255
    for (const s of a.trail) {
      const age = s.age
      const k = s.magnitude * exp(-2.7 * age)
      const x = s.x + age * s.dir * 119,
        y = ridge(x)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(-0.244)
      glow(0, 5, 100, 18, '#ffe7ae', 0.77 * k)
      glow(14 * s.dir, -8 - 20 * age, 96, 19, '#fff3ca', 0.58 * k)
      ctx.fillStyle = '#fff4d1'
      for (const grain of grains) {
        const life = age / grain.duration
        const alpha = k * (1 - life) * 0.77
        if (alpha < 0.004) continue
        const px = grain.start + s.dir * (life * 58 + 10) * grain.drift
        const py = grain.offset - sin(PI * life) * grain.lift
        ctx.globalAlpha = alpha
        ctx.fillRect(px, py, s.dir * grain.length, grain.width)
      }
      ctx.restore()
    }
    if (a.power > 0.005) {
      const y = max(ridge(a.x) + 9, a.y)
      ctx.translate(a.x, y)
      ctx.rotate(-0.25)
      glow(0, 0, 142, 21, '#ffdf99', a.power * 0.36)
    }
    ctx.restore()
  }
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
    tide: input.tide,
    breeze: input.breeze,
    steer(x: number, y: number, amount: number) {
      input.steer(x, y, amount)
      sky.steer(x, y, amount * (scene === 'dune' ? 0.4 : 0.92))
    },
    paint(dt: number, held: boolean, arrival: number) {
      input.advance(dt, held)
      if (scene === 'night') {
        // The contact already eases toward the finger. A second target
        // would pull the highlight toward a stale bearing on the first tap.
        air.angle = limit(
          (contact.y - 234) / 315 + (contact.x - 780) / 1520,
          -0.62,
          0.42,
        )
        air.edgeAngle +=
          (air.angle - air.edgeAngle) * contact.power * (1 - exp(-dt * 20))
      }
      if (held) air.age = 0
      sky.paint(dt)
      switch (scene) {
        case 'mountains':
          valley(contact, arrival)
          break
        case 'coast':
          ripples(contact)
          break
        case 'dune':
          sand(contact)
          break
        case 'night':
          eclipse(contact, air.time)
          break
      }
    },
  }
}
