// The paintings use 1200 × 800. The wide photographs use their original
// 1024 × 512 coordinates, with a fixed crop shared by the image and effects.
const scenes = [
  {
    title: '晴海',
    file: 'day',
    action: '吹一阵风',
    hint: '轻点水面、天空或灯塔，看海风经过。',
    key: [344, 569],
    focus: 57,
    accent: '#185fcb',
  },
  {
    title: '星蚀',
    file: 'night',
    action: '蚀光',
    hint: '沿亮边轻划，光会顺着弧线走。',
    key: [862, 213],
    focus: 52,
    accent: '#5359a3',
  },
  {
    title: '海岸',
    file: 'afterglow',
    action: '落日余晖',
    hint: '轻点夕阳或水面，看海上的倒影。',
    key: [680, 378],
    focus: 64,
    accent: '#a64621',
  },
  {
    title: '沙丘',
    file: 'dune',
    action: '风过沙脊',
    hint: '沿着沙脊轻划，看细沙顺风掠过。',
    key: [640, 326],
    focus: 57,
    accent: '#9b4d21',
  },
  {
    title: '山林',
    file: 'first-light',
    action: '山雾散开',
    hint: '轻点山谷，看雾从坡前缓缓散开。',
    key: [595, 278],
    focus: 62,
    accent: '#32664d',
  },
]
let scene = 1
const photoLeft = 164,
  photoScale = 800 / 512
// Scene time never depends on the number of people in the room. Pointer motion
// steers an existing light or a gust and never spawns a second copy of it.
const clampTo = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const bell = x => Math.exp(-x * x)
const mix = (a, b, t) => a + (b - a) * t
const field = new Float32Array(256 * 256)
let seed = 195
for (let i = 0; i < field.length; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  field[i] = seed / 4294967296
}
function noise(x, y) {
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
    mix(field[y0 + x0], field[y0 + x1], a),
    mix(field[y1 + x0], field[y1 + x1], a),
    b,
  )
}
// Build a continuous band from different scales of noise. The soft edges
// let distant layers pass each other without sliding a rectangular image.
const banks = new Map()
function bank(color) {
  if (banks.has(color)) return banks.get(color)
  const tile = document.createElement('canvas')
  const w = (tile.width = 768),
    h = (tile.height = 144)
  const ctx = tile.getContext('2d'),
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
function wisp(x, y, w, h, tint, opacity, rotation = 0) {
  if (opacity < 0.004) return
  c.save()
  c.translate(x, y)
  c.rotate(rotation)
  c.globalAlpha = clamp(opacity)
  c.drawImage(bank(tint), -w / 2, -h / 2, w, h)
  c.restore()
}
const air = '#fff3dc',
  dust = '#ffdfad'
const weather = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  weight: 0,
  started: -99,
  angle: 0,
  swell: 0,
}
function clearWeather() {
  weather.weight = weather.swell = 0
  weather.started = -99
  weather.angle = 0
}
function steer(x, y) {
  if (weather.weight < 0.005) {
    weather.x = x
    weather.y = y
  }
  weather.targetX = x
  weather.targetY = y
  weather.started = time
  // One continuous response, including when the viewer changes direction.
  if (scene === 1)
    weather.angle = clampTo(
      Math.atan2(y - 314, Math.max(x - 632, 40)),
      -0.54,
      0.43,
    )
}
function atmosphere(dt) {
  const decay = 1 - smooth((time - weather.started - 0.65) / 2.65)
  const ease = 1 - exp(-dt * 5.6)
  weather.weight = mix(weather.weight, decay, ease)
  weather.x = mix(weather.x, weather.targetX, 1 - exp(-dt * 9))
  weather.y = mix(weather.y, weather.targetY, 1 - exp(-dt * 9))
  const power = weather.weight
  const a = time - gust
  // A second press sustains the wind instead of cutting it back to zero.
  const envelope = smooth(a / 1.2) * (1 - smooth((a - 1.6) / 3.1))
  weather.swell = mix(
    weather.swell,
    envelope,
    1 - exp(-dt * (envelope > weather.swell ? 5 : 2.4)),
  )
  const swell = weather.swell
  if (!enhanced) return
  c.save()
  if (scene >= 2) {
    c.scale(photoScale, photoScale)
    c.translate(-photoLeft, 0)
  }
  ;[null, eclipse, coast, dune, forest][scene](time, power, swell, dt)
  c.restore()
}

// The crescent touches the upper ridge at (843,433). Keep the disk dark
// and the glint on the sunlit edge, even when the pointer crosses the disk.
// Feather both ends of the lit arc. A hard sector would leave a line in the sky.
const rimLight = document.createElement('canvas')
rimLight.width = 200
rimLight.height = 358
function buildRim() {
  const ctx = rimLight.getContext('2d')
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
let edgeAngle = 0.28
function eclipse(t, power, swell, dt) {
  const drift = 0.08 + 0.26 * sin(t * 0.29 + 1.7)
  const target = mix(drift - 0.36 * swell, weather.angle, power)
  edgeAngle = mix(edgeAngle, target, 1 - exp(-dt * 3.3))
  const a = edgeAngle
  const x = 632 + 242 * cos(a),
    y = 314 + 242 * sin(a)
  const strength = 0.38 + 0.43 * swell + 0.34 * power + 0.14 * cos(t * 1.28)
  const ridge = new Path2D(
    'M0 0H1200V410L1135 372 1074 393 982 367 908 415 842 434 793 430 743 437 655 487 590 486 535 466 448 446 393 453 316 427 226 410 136 351 36 378 0 366Z',
  )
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

// A field of short wavelets, drawn in perspective. Nearer crests travel
// farther per frame. Only slopes facing the low sun catch the gold light.
const waterLayer = document.createElement('canvas')
waterLayer.width = 384
waterLayer.height = 148
const ocean = waterLayer.getContext('2d'),
  seaLight = ocean.createImageData(waterLayer.width, waterLayer.height)
const shoal = new Path2D(
  'M164 399L215 380 310 364 346 354 372 358 405 359 459 358 434 342 400 342 374 321 338 309 340 300 589 299 640 291 932 291V512H164Z',
)
function coast(t, power, swell) {
  const sun = power * smooth((321 - weather.y) / 55)
  const wind = power - sun
  const shift = swell * 0.65 + sun
  halo(719, 264, 101 + shift * 47, '#ffca64', 0.14 + 0.34 * shift)
  halo(718, 284, 172, '#ffba5c', 0.07 + 0.2 * shift, 0.08)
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
      const px = col * 2 + 164
      const u = col * q * 0.062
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
  c.save()
  c.clip(shoal)
  c.globalAlpha = 1
  c.drawImage(waterLayer, 164, 290, 768, 222)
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

// The crest and the next slip face are traced independently. Most of the
// sand stays down on the surface, with only a thin veil carried over the lip.
const sandline = [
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
]
function heightAt(x) {
  for (let i = 1; i < sandline.length; i++) {
    const [a, b] = sandline[i - 1],
      [d, e] = sandline[i]
    if (x < d) return mix(b, e, (x - a) / (d - a))
  }
  return 103
}
// Keep the trajectory of each grain stable and out of the frame loop.
let grains
function createGrains() {
  return Array.from({ length: 400 }, (_, i) => ({
    phase: rand(i + 19),
    speed: 0.54 + rand(i + 81) * 1.1,
    origin: 174 + 821 * rand(i),
    distance: 14 + 45 * rand(i + 57),
    offset: 12 * rand(i + 66),
    lift: rand(i + 804) ** 3,
    width: 0.8 + rand(71 + i) * 1.3,
  }))
}
function dune(t, power, swell) {
  const wind = 0.26 + 0.12 * sin(t * 1.3) + 0.58 * swell
  const center = weather.x - 96 * smooth((t - weather.started) / 2.85)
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
  grains ??= createGrains()
  c.fillStyle = '#ffedc6'
  for (const grain of grains) {
    const p = (grain.phase + t * grain.speed) % 1
    const x = grain.origin - p * grain.distance
    if (x < photoLeft - 2 || x > photoLeft + 768) continue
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
// Two valley ridges frame separate layers of fog. The nearest trees always
// stay in front, so a breeze can reveal the deeper slope without whitening it.
const middle = new Path2D(
  'M164 0H932V196L860 207 783 198 674 218 564 257 510 257 423 281 330 314 164 276Z',
)
const treeline = new Path2D(
  'M164 0H932V336L851 306 755 349 596 386 494 356 400 336 339 326 274 322 164 279Z',
)
const nearTrees = new Path2D(
  'M164 0H932V430L860 399 795 389 758 391 693 412 623 430 550 415 410 391 334 383 258 346 164 322Z',
)
function forest(t, power, swell) {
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

let swapVersion = 0
const backdrop = document.querySelector('figure img')
function resetFade() {
  $('figure .outgoing')?.remove()
}
async function chooseScene(index) {
  const version = ++swapVersion
  const url = $('#themes button:nth-child(' + (index + 1) + ') img').src
  const preload = new Image()
  preload.src = url
  await preload.decode()
  if (version !== swapVersion || index === scene) return
  resetFade()
  if (!paused && !document.hidden) {
    const old = document.createElement('canvas')
    old.className = 'outgoing'
    old.width = 1200
    old.height = 800
    old.style.setProperty('--focus', scenes[scene].focus + '%')
    const ctx = old.getContext('2d')
    if (scene >= 2)
      ctx.drawImage(backdrop, photoLeft, 0, 768, 512, 0, 0, 1200, 800)
    else ctx.drawImage(backdrop, 0, 0)
    ctx.drawImage(canvas, 0, 0)
    canvas.after(old)
    const fade = old.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 460,
      easing: 'ease-in-out',
      fill: 'both',
    })
    fade.onfinish = fade.oncancel = () => old.remove()
  }
  showScene(index, url)
}
function showScene(index, url) {
  const spec = scenes[index]
  scene = index
  backdrop.src = url
  backdrop.alt = spec.title
  $('figure').style.setProperty('--focus', spec.focus + '%')
  document.body.style.setProperty('--accent', spec.accent)
  document.body.dataset.theme = String(index)
  for (const [i, button] of [
    ...document.querySelectorAll('#themes button'),
  ].entries())
    button.setAttribute('aria-pressed', String(i === index))
  settle()
  if (index === 1) edgeAngle = 0.08 + 0.26 * sin(time * 0.29 + 1.7)
  if (index === 0 && !paused && enhanced && !document.hidden) gust = time
  bounds()
  labels()
  wake()
}
function mountThemes() {
  scenes.forEach(({ title, file }, i) => {
    const button = document.createElement('button')
    const thumb = document.createElement('img')
    thumb.alt = ''
    const base =
      file === 'day' || file === 'night'
        ? '../../../../packages/client/src/assets/stills/'
        : '../../../assets/stills/'
    thumb.src = base + file + '.webp'
    button.append(thumb, title)
    button.setAttribute('aria-pressed', String(i === scene))
    button.onclick = () => chooseScene(i)
    $('#themes').append(button)
  })
}
