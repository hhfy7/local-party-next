import type { Scene } from './screeningScenes'

// Work in the still's own coordinates. The scene plane applies the exact
// same scale, mobile crop and entry transition to both image and canvas.
export type Landscape = Exclude<Scene['id'], 'day'>
const { sin, cos, PI, abs, exp } = Math
const tau = 2 * PI
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const rand = (n: number) =>
  ((sin(n * 78.233 + 56.1) * 43758.5453) % 1) / 2 + 0.5
const glows = new Map<string, HTMLCanvasElement>()
const clampTo = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v))
const bell = (x: number) => Math.exp(-x * x)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const field = new Float32Array(256 * 256)
let seed = 195
for (let i = 0; i < field.length; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  field[i] = seed / 4294967296
}
function noise(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j
  const a = u * u * (3 - 2 * u),
    b = v * v * (3 - 2 * v)
  const x0 = i & 255,
    x1 = (i + 1) & 255,
    y0 = (j & 255) << 8,
    y1 = ((j + 1) & 255) << 8
  return mix(
    mix(field[y0 + x0]!, field[y0 + x1]!, a),
    mix(field[y1 + x0]!, field[y1 + x1]!, a),
    b,
  )
}
// Build a continuous band from different scales of noise. The soft edges
// let distant layers pass each other without sliding a rectangular image.
const banks = new Map<string, HTMLCanvasElement>()
function bank(color: string) {
  const cached = banks.get(color)
  if (cached) return cached
  const tile = document.createElement('canvas')
  const w = (tile.width = 768),
    h = (tile.height = 144)
  const ctx = tile.getContext('2d')!,
    image = ctx.createImageData(w, h)
  const rgb = parseInt(color.slice(1), 16)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = i / 67,
        y = j / 39
      const warp = noise(x * 0.68, y * 0.57)
      let n = 0
      for (let k = 1; k <= 32; k *= 2)
        n += (noise(x * k, (y + warp * 0.68) * k) - 0.5) / k
      const edge =
        bell((i - w / 2) / (w * 0.305)) * bell((j - h * 0.47 + n * 28) / 31)
      const off = (j * w + i) * 4
      image.data[off] = rgb >> 16
      image.data[off + 1] = (rgb >> 8) & 255
      image.data[off + 2] = rgb & 255
      image.data[off + 3] =
        255 *
        edge *
        clamp(0.48 + n * 1.06) *
        smooth(Math.min(i, w - i) / 48) *
        smooth(Math.min(j, h - j) / 12)
    }
  ctx.putImageData(image, 0, 0)
  banks.set(color, tile)
  return tile
}
function brushes(c: CanvasRenderingContext2D) {
  function oval(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    a: number,
  ) {
    c.globalAlpha = clamp(a)
    c.fillStyle = color
    c.beginPath()
    c.ellipse(x, y, w, h, 0, 0, tau)
    c.fill()
  }
  // The palette is fixed. Reuse each glow across the small glints and mist.

  function halo(
    x: number,
    y: number,
    r: number,
    color: string,
    a: number,
    ratio = 1,
  ) {
    if (a < 0.004) return
    let tile = glows.get(color)
    if (!tile) {
      tile = document.createElement('canvas')
      tile.width = tile.height = 128
      const ctx = tile.getContext('2d')!
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
      g.addColorStop(0, color)
      g.addColorStop(0.26, color + '72')
      g.addColorStop(1, color + '00')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 128, 128)
      glows.set(color, tile)
    }
    const saved = c.globalAlpha
    c.globalAlpha = clamp(a)
    c.drawImage(tile, x - r, y - r * ratio, r * 2, r * 2 * ratio)
    c.globalAlpha = saved
  }
  function wisp(
    x: number,
    y: number,
    w: number,
    h: number,
    tint: string,
    opacity: number,
    rotation = 0,
  ) {
    if (opacity < 0.004) return
    c.save()
    c.translate(x, y)
    c.rotate(rotation)
    c.globalAlpha = clamp(opacity)
    c.drawImage(bank(tint), -w / 2, -h / 2, w, h)
    c.restore()
  }
  return { c, halo, oval, wisp }
}
type Brushes = ReturnType<typeof brushes>
const air = '#fff3dc',
  dust = '#ffdfad'

// Only numbers travel with the route handoff. Retaining a painter instead
// would keep the detached entry canvas and all its backing stores alive.
export interface Weather {
  scene: Landscape
  time: number
  targetX: number
  targetY: number
  weight: number
  intensity: number
  edgeAngle: number
  x: number
  y: number
  angle: number
  age: number
}
type Draw = (t: number, power: number, swell: number, dt: number) => void

export function createLandscape(
  canvas: HTMLCanvasElement,
  scene: Landscape,
  previous: Weather | null,
) {
  const c = canvas.getContext('2d')
  if (!c) return
  const weather: Weather =
    previous?.scene === scene
      ? previous
      : {
          scene,
          time: 0,
          targetX: 0,
          targetY: 0,
          intensity: 0,
          weight: 0,
          edgeAngle: 0.28,
          x: 0,
          y: 0,
          age: 99,
          angle: 0,
        }
  const draw = {
    night: makeEclipse,
    coast: makeCoast,
    dune: makeDune,
    mountains: makeForest,
  }[scene](brushes(c), weather)
  return {
    weather,
    steer(x: number, y: number, amount: number) {
      if (weather.weight < 0.005) {
        weather.x = x
        weather.y = y
      }
      weather.targetX = x
      weather.targetY = y
      weather.age = 0
      weather.intensity = amount
      if (scene === 'night')
        weather.angle = clampTo(
          Math.atan2(y - 314, Math.max(x - 632, 40)),
          -0.54,
          0.43,
        )
    },
    paint(dt: number) {
      weather.time += dt
      weather.age += dt
      const decay = 1 - smooth((weather.age - 0.65) / 2.65)
      weather.weight = mix(
        weather.weight,
        decay * weather.intensity,
        1 - exp(-dt * 5.6),
      )
      weather.x = mix(weather.x, weather.targetX, 1 - exp(-dt * 9))
      weather.y = mix(weather.y, weather.targetY, 1 - exp(-dt * 9))
      // A low, slowly varying breeze doesn't restart with each input.
      const swell = 0.22 + 0.18 * sin(weather.time * 0.63)
      c.clearRect(0, 0, canvas.width, canvas.height)
      c.save()
      draw(weather.time, weather.weight, swell, dt)
      c.restore()
    },
  }
}
function makeEclipse({ c, halo, oval, wisp }: Brushes, weather: Weather): Draw {
  // The crescent touches the upper ridge at (843,433). Keep the disk dark
  // and the glint on the sunlit edge, even when the pointer crosses the disk.
  // Feather both ends of the lit arc. A hard sector would leave a line in the sky.
  const rimLight = document.createElement('canvas')
  rimLight.width = 200
  rimLight.height = 358
  function buildRim() {
    const ctx = rimLight.getContext('2d')!
    const rim = ctx.createRadialGradient(-136, 222, 237, -136, 222, 333)
    rim.addColorStop(0, '#ffd79d00')
    rim.addColorStop(0.075, '#ffcc8e58')
    rim.addColorStop(0.18, '#ffb78024')
    rim.addColorStop(1, '#ff906000')
    ctx.fillStyle = rim
    ctx.fillRect(0, 0, 200, 358)
    const mask = ctx.createLinearGradient(0, 0, 0, 358)
    mask.addColorStop(0, '#0000')
    mask.addColorStop(0.32, '#000')
    mask.addColorStop(0.85, '#000')
    mask.addColorStop(1, '#0000')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = mask
    ctx.fillRect(0, 0, 200, 358)
  }
  buildRim()
  const ridge = new Path2D(
    'M0 0H1200V410L1135 372 1074 393 982 367 908 415 842 434 793 430 743 437 655 487 590 486 535 466 448 446 393 453 316 427 226 410 136 351 36 378 0 366Z',
  )
  return (t, power, swell, dt) => {
    const drift = 0.08 + 0.26 * sin(t * 0.29 + 1.7)
    const target = mix(drift - 0.36 * swell, weather.angle, power)
    weather.edgeAngle = mix(weather.edgeAngle, target, 1 - exp(-dt * 3.3))
    const a = weather.edgeAngle
    const x = 632 + 242 * cos(a),
      y = 314 + 242 * sin(a)
    const strength = 0.38 + 0.43 * swell + 0.34 * power + 0.14 * cos(t * 1.28)
    c.save()
    c.clip(ridge)
    for (let i = 0; i < 136; i++) {
      const px = rand(i + 50) * 1200,
        py = rand(i + 4) * 448
      if (Math.hypot(px - 632, py - 314) < 254) continue
      const bright = (0.5 + 0.5 * sin(t * (0.63 + rand(i + 11) * 1.4) + i)) ** 4
      const size = 0.45 + rand(i + 380) * 0.82
      oval(px, py, size, size, '#dfeeff', bright * 0.72)
      if (i % 7 === 0) halo(px, py, 6, '#c5dcff', 0.3 * bright)
    }
    c.globalCompositeOperation = 'lighter'
    c.globalAlpha = clamp(strength)
    c.drawImage(rimLight, 768, 92)
    for (let i = 0; i < 28; i++) {
      const angle = a + (i - 14) * 0.012
      const shine = bell((i - 14) / 6) * strength
      halo(
        632 + 242 * cos(angle),
        314 + 242 * sin(angle),
        19,
        '#ff9e59',
        shine * 0.28,
      )
    }
    halo(x, y, 123, '#ff9440', strength * 0.82)
    halo(x, y, 38, '#fff3bc', strength)
    halo(x, y, 9, '#fffbea', 0.9)
    halo(x, y, 90, '#ffd79c', strength * 0.22, 0.045)
    c.restore()
    // Light rolls down into an existing pocket of mist, behind the dark ridge.
    halo(796, 455, 231, '#ffb575', 0.17 + 0.14 * strength, 0.41)
    wisp(574 + 62 * sin(0.18 * t), 487, 538, 62, air, 0.19)
    wisp(
      834 + 72 * sin(0.12 * t),
      505,
      634,
      56,
      dust,
      0.22 + 0.16 * strength,
      -0.08,
    )
    wisp(517 - 65 * sin(0.16 * t), 558, 702, 74, air, 0.19, 0.12)
  }
}
function makeCoast({ c, halo, oval }: Brushes, weather: Weather): Draw {
  // A field of short wavelets, drawn in perspective. Nearer crests travel
  // farther per frame. Only slopes facing the low sun catch the gold light.
  const waterLayer = document.createElement('canvas')
  waterLayer.width = 384
  waterLayer.height = 148
  const ocean = waterLayer.getContext('2d')!,
    seaLight = ocean.createImageData(waterLayer.width, waterLayer.height)
  const shoal = new Path2D(
    'M0 449L164 399 215 380 310 364 346 354 372 358 405 359 459 358 434 342 400 342 374 321 338 309 340 300 589 299 640 291 1024 291V512H0Z',
  )
  let lastWater = -1
  function water(t: number, wind: number, shift: number, swell: number) {
    const pixels = seaLight.data
    for (let row = 0; row < waterLayer.height; row++) {
      const z = row / waterLayer.height,
        q = 1 / (0.35 + z)
      const phase = 52 * Math.log(0.35 + z) - t * 3.7
      const mask = smooth(z * 30)
      const spread = 26 + z * 128
      const near = wind * bell((z * 222 + 290 - weather.y) / 35)
      const reflection = 719 + 12 * sin(z * 21 + t)
      for (let col = 0; col < waterLayer.width; col++) {
        const px = (col * 1024) / waterLayer.width
        const u = px * q * 0.031
        const n = noise(u + t * 0.38, phase * 0.54)
        const sharp = noise(6 + u * 2.4, phase * 1.81 + t * 1.44)
        const w =
          sin(phase * 0.82 + 3.5 * n + 2 * sharp + 0.58 * sin(u * 0.8 + t)) +
          n -
          0.5
        const glint = bell((px - reflection) / spread)
        const local = near < 0.01 ? 0 : near * bell((px - weather.x) / 115)
        const catchLight = clamp((w - 0.53) * 1.7) * (0.2 + 0.8 * sharp)
        const sparkle =
          catchLight *
          catchLight *
          catchLight *
          (0.57 + 0.54 * shift + local * 0.62) *
          glint
        const shade = w > 0
        const alpha =
          mask * (sparkle + 0.13 * abs(w) * (0.85 + local + swell * 0.36))
        const r = shade ? mix(169, 255, clamp(7 * sparkle)) : 7
        const g = shade ? mix(193, 206, clamp(7 * sparkle)) : 34
        const b = shade ? mix(180, 103, clamp(8 * sparkle)) : 36
        const k = (row * waterLayer.width + col) * 4
        pixels[k] = r
        pixels[k + 1] = g
        pixels[k + 2] = b
        pixels[k + 3] = alpha * 255
      }
    }
    ocean.putImageData(seaLight, 0, 0)
  }
  return (t, power, swell) => {
    const sun = power * smooth((321 - weather.y) / 55)
    const wind = power - sun
    const shift = swell * 0.65 + sun
    halo(719, 264, 101 + shift * 47, '#ffca64', 0.14 + 0.34 * shift)
    halo(718, 284, 172, '#ffba5c', 0.07 + 0.2 * shift, 0.08)
    // Reuse the wave field between fast gesture frames. The bright
    // crests and reacting hulls are composited separately on every draw.
    if (t - lastWater >= 1 / 24 - 0.001) {
      lastWater = t
      water(t, wind, shift, swell)
    }
    c.save()
    c.clip(shoal)
    c.globalAlpha = 1
    c.drawImage(waterLayer, 0, 290, 1024, 222)
    // Discontinuous foam follows a crest, disperses, and never extends onto land.
    for (let i = 0; i < 7; i++) {
      const p = (t * 0.218 + rand(i + 235)) % 1
      const x = 368 + rand(i + 21) * 494 - 74 * p
      const y = 327 + rand(i + 87) * 112 + p * 38
      const k = sin(PI * p) ** 2
      for (let j = 0; j < 100; j++) {
        const v = j * 0.01
        const f = noise(v * 4 + i, p * 4)
        const h = y + 4 * sin(6 * v + 3.4 * i) + 4 * f + rand(j + i) * 2.7
        oval(
          x + v * 133,
          h,
          1.7,
          0.48 + rand(j) * 0.72,
          '#fff6d6',
          k * f * f * sin(PI * v) * 0.94,
        )
      }
    }
    c.restore()
  }
}
function makeDune({ c, wisp }: Brushes, weather: Weather): Draw {
  // The crest and the next slip face are traced independently. Most of the
  // sand stays down on the surface, with only a thin veil carried over the lip.
  const sandline: [number, number][] = [
    [0, 345],
    [147, 309],
    [215, 292],
    [283, 274],
    [354, 260],
    [433, 235],
    [505, 217],
    [587, 198],
    [636, 188],
    [723, 164],
    [803, 140],
    [889, 118],
    [958, 103],
    [1024, 88],
  ]
  function heightAt(x: number) {
    for (let i = 1; i < sandline.length; i++) {
      const [a, b] = sandline[i - 1]!,
        [d, e] = sandline[i]!
      if (x < d) return mix(b, e, (x - a) / (d - a))
    }
    return 88
  }
  // Keep the trajectory of each grain stable and out of the frame loop.
  function createGrains() {
    return Array.from({ length: 400 }, (_, i) => ({
      phase: rand(i + 19),
      speed: 0.54 + rand(i + 81) * 1.1,
      origin: 1090 * rand(i),
      distance: 14 + 45 * rand(i + 57),
      offset: 12 * rand(i + 66),
      lift: rand(i + 804) ** 3,
      width: 0.8 + rand(71 + i) * 1.3,
    }))
  }
  const grains = createGrains()
  return (t, power, swell) => {
    const wind = 0.26 + 0.12 * sin(t * 1.3) + 0.58 * swell
    const center = weather.x - 96 * smooth(weather.age / 2.85)
    const speed = t * 57
    for (let i = 0; i < 12; i++) {
      const x =
        -12 +
        ((((i * 94 - speed * (0.68 + 0.17 * rand(i))) % 1130) + 1130) % 1130)
      const y = heightAt(x)
      const local = power * bell((x - center) / 159)
      const h = wind + local * 0.77
      wisp(
        x,
        y - 3 - h * 8,
        302,
        26 + h * 64,
        dust,
        (0.16 + 0.36 * h) * (0.62 + rand(i) * 0.7),
        -0.23,
      )
      wisp(x, y + 11, 327, 31, air, 0.18 * h, -0.26)
      if (local > 0.01) {
        const anchor = clampTo(weather.y, y, y + 65)
        wisp(x, anchor - 4, 208, 27, dust, local * 0.64, -0.21)
      }
    }

    c.fillStyle = '#ffedc6'
    for (const grain of grains) {
      const p = (grain.phase + t * grain.speed) % 1
      const x = grain.origin - p * grain.distance
      if (x < -2 || x > 1024) continue
      const boost = wind + power * bell((x - center) / 112)
      const arc = sin(PI * p)
      const y = heightAt(x) + grain.offset - arc * (3 + boost * 37 * grain.lift)
      c.globalAlpha = clamp(arc * boost * 0.52)
      c.fillRect(x, y, grain.width, 0.66)
    }
    // Low grazing light on the existing second ridge.
    for (let i = 0; i < 8; i++) {
      const x = 166 + i * 107 + 38 * cos(t * 0.78)
      const y = 416 - 0.174 * x - 0.000164 * x * x
      wisp(x, y, 331, 21, dust, 0.26 * wind, -0.23)
    }
  }
}
function makeForest({ c, halo, wisp }: Brushes, weather: Weather): Draw {
  // Two valley ridges frame separate layers of fog. The nearest trees always
  // stay in front, so a breeze can reveal the deeper slope without whitening it.
  const middle = new Path2D(
    'M0 0H1024V196L860 207 783 198 674 218 564 257 510 257 423 281 330 314 164 276 0 249Z',
  )
  const treeline = new Path2D(
    'M0 0H1024V336L851 306 755 349 596 386 494 356 400 336 339 326 274 322 164 279 0 236Z',
  )
  const nearTrees = new Path2D(
    'M0 0H1024V430L860 399 795 389 758 391 693 412 623 430 550 415 410 391 334 383 258 346 164 322 0 287Z',
  )
  return (t, power, swell) => {
    const cx = weather.x
    const opening = 0.72 * swell + 0.55 * power
    const warmth = 0.26 + 0.09 * sin(t * 0.67) + 0.22 * opening
    halo(658, 70, 153, '#ffe7ac', warmth, 0.67)
    c.save()
    c.clip(middle)
    // The upper bank passes behind the middle ridge.
    for (let i = 0; i < 4; i++) {
      const x = 186 + i * 186 + 93 * sin(0.172 * t + i * 0.75)
      const clear = power * bell((cx - x) / 162)
      wisp(
        x + clear * 55,
        224 + 11 * sin(i * 5 + t * 0.58),
        458,
        88,
        air,
        0.66 - 0.4 * clear,
        -0.05,
      )
    }
    c.restore()
    c.save()
    c.clip(treeline)
    const gap = 478 + 81 * cos(t * 0.36) + power * (cx - 504) * 0.42
    wisp(gap - 118 - opening * 101, 279, 561, 114, air, 0.61, 0.091)
    wisp(gap + 123 + opening * 123, 301, 442, 83, air, 0.8, -0.147)
    c.restore()
    c.save()
    c.clip(nearTrees)
    wisp(
      751 - 92 * sin(0.23 * t),
      359 + 7 * sin(t * 0.5),
      599,
      88,
      air,
      0.66 - 0.21 * opening,
      -0.022,
    )
    wisp(487 - 105 * sin(0.25 * t), 376, 560, 118, air, 0.37, 0.155)
    c.restore()
    // A broad moving patch of light and its shaded edge, without parallel beams.
    const patch = 588 + 94 * cos(t * 0.44) + power * (cx - 545) * 0.58
    halo(patch, 283, 226, '#ffdf9e', 0.15 + 0.22 * opening, 0.56)
    halo(patch - 263, 327, 267, '#142e29', 0.09 + 0.1 * opening, 0.44)
  }
}
