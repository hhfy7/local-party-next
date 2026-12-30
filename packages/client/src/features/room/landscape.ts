// Work in the still's own coordinates. The scene plane applies the exact
// same scale, mobile crop and entry transition to both image and canvas.
const { sin, cos, PI, exp } = Math
const tau = 2 * PI
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const rand = (n: number) =>
  ((sin(n * 78.233 + 56.1) * 43758.5453) % 1) / 2 + 0.5
const glows = new Map<string, HTMLCanvasElement>()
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
  time: number
  weight: number
  intensity: number
  edgeAngle: number
  angle: number
  age: number
}
type Draw = (t: number, power: number, swell: number, dt: number) => void

export function createLandscape(
  canvas: HTMLCanvasElement,
  previous: Weather | null,
) {
  const c = canvas.getContext('2d')
  if (!c) return
  const weather: Weather = previous ?? {
    time: 0,
    intensity: 0,
    weight: 0,
    edgeAngle: 0.28,
    age: 99,
    angle: 0,
  }
  const draw = makeEclipse(brushes(c), weather)
  return {
    weather,
    steer(amount: number) {
      weather.age = 0
      weather.intensity = amount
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
