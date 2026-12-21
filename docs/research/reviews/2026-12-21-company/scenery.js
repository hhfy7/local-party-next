// All positions below are in original image coordinates. Only the illuminated
// windows, sails, walkers and stars belong to this proposal.
const { cos, sin, PI, sqrt } = Math
const sat = x => Math.min(1, Math.max(0, x))
const ease = x => sat(x) ** 2 * (3 - 2 * sat(x))
const lerp = (a, b, k) => a + (b - a) * k
const seed = i => (((sin(i * 74.31 + 231) * 829.57) % 1) + 1) % 1
const pulse = x => Math.exp(-x * x)
const ctx = document
  .querySelector('#picture')
  .getContext('2d', { alpha: false })

function path(d, fill, stroke, width = 0.5) {
  const p = new Path2D(d)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill(p)
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = width
    ctx.stroke(p)
  }
}
function line(x, y, a, b, color, width) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(a, b)
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}
function fill(x, y, w, h, color) {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}
function dot(x, y, w, h, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, w, h, 0, 0, PI * 2)
  ctx.fill()
}
function glow(x, y, w, h, tint, alpha) {
  if (alpha < 0.002) return
  ctx.save()
  ctx.globalAlpha *= sat(alpha)
  ctx.translate(x, y)
  ctx.scale(w, h)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  g.addColorStop(0, tint)
  g.addColorStop(0.32, tint + '75')
  g.addColorStop(1, tint + '00')
  fill(-1, -1, 2, 2, g)
  ctx.restore()
}
function pine(x, y, h, shade, phase) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(h, h)
  line(0, 0, 0, -1, shade, 0.023)
  for (let i = 0; i < 24; i++) {
    const side = i % 2 ? 1 : -1,
      w = (i + 7) * (0.004 + seed(phase + i) * 0.004) * side
    const a = -0.99 + i * 0.037
    path('M0 ' + a + 'l' + w + ' .13L0 ' + (a + 0.084) + 'Z', shade)
  }
  ctx.restore()
}

function cabin(x, y, scale, t, brightness, phase) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  const light = brightness * (0.96 + 0.04 * sin(1.7 * t + phase))
  // Smoke is carried by the same cross-valley breeze before it disperses.
  for (let k = 0; k < 32; k++) {
    const u = (k / 32 + t * 0.067 + phase * 0.183) % 1
    glow(
      (phase > 4 ? 5.6 : -5.6) + u * u * 24 + 1.9 * u * sin(u * 9 - t * 0.68),
      -16 - u * 32,
      1.3 + 8 * u,
      3 + 3 * u,
      '#ffe4bc',
      0.12 * (1 - u) * ease(u * 8) * brightness,
    )
  }
  glow(1, -1, 30, 8, '#12291f', 0.76)
  for (let i = 0; i < 6; i++)
    pine(-14 + i * 6, 1, 10 + seed(i + phase) * 14, '#24392ded', i * 25 + phase)
  // The two houses have different eaves and orientation.
  const mirrored = phase > 4
  ctx.save()
  if (mirrored) ctx.scale(-1, 1)
  path('M-12 -9L-5 -15L6 -14L12 -8V0L-1 1L-12 -1Z', '#4b3829')
  path('M-2 -8L5 -15L12 -8V0L-2 1Z', '#684830')
  for (let i = 1; i < 8; i++) line(-12, -i, 11, -i - 0.4, '#281c1b85', 0.28)
  path('M-14 -8L-7 -16L5 -15L-2 -7Z', '#31332a')
  path('M-14 -8L-7 -16L5 -15L13 -8L12 -7L5 -13L-1 -6Z', '#261f1c')
  path('M-14 -8L-7 -16L5 -15L-2 -7Z', '#525144')
  line(-7, -16, 5, -15, '#c09867', 0.62)
  line(5, -15, 13, -8, '#af8454', 0.61)
  fill(-7, -19, 2.4, 6, '#43362a')
  fill(-7.4, -19, 3.3, 1.1, '#232923')
  fill(6, -6, 3.5, 6, '#2c251d')
  glow(0, -4, 23, 14, '#ff9436', 0.48 * light)
  for (const [a, b, w, h] of [
    [-10, -6, 2.9, 3.5],
    [-5.8, -6, 2.4, 3.5],
    [0.3, -6.3, 4.5, 3.9],
    [4, -11, 1.7, 1.9],
  ]) {
    fill(a - 0.45, b - 0.45, w + 0.9, h + 0.9, '#251e19')
    ctx.save()
    ctx.globalAlpha *= light
    fill(a, b, w, h, '#ffb038')
    fill(a, b + 0.5, w, h * 0.68, '#ffe8a0')
    if (w > 2.5) line(a + w * 0.5, b, a + w * 0.5, b + h, '#784428', 0.43)
    glow(a + w * 0.5, b + h * 0.5, 6.8, 5.1, '#ffa62e', 0.82)
    ctx.restore()
  }
  glow(-1, -2, 22, 10, '#ffab37', 0.32 * light)
  glow(3, 1, 13, 2.8, '#ffc45b', 0.45 * light)
  ctx.restore()
  for (let i = 0; i < 20; i++) {
    const u = i * 1.8 - 17
    pine(
      u,
      2 + seed(i) * 1.8,
      1 + Math.abs(u) ** 2 * 0.025 * seed(i + 8),
      '#1c3329e8',
      i + phase,
    )
  }
  ctx.restore()
}
function valley(t, p) {
  // Both houses have been there all along. Mist clears just before the lamp warms.
  const open = ease((p - 0.1) / 0.55)
  const warm = ease((p - 0.32) / 0.4)
  cabin(432, 379, 1.19, t, 1, 2)
  cabin(696, 410, 1.04, t, warm, 9)
  glow(
    690 + sin(0.28 * t) * 8 + open * 50,
    396,
    99,
    26,
    '#eae2bf',
    0.37 - 0.29 * open,
  )
  glow(652 + open * 50, 385, 157, 35, '#ece9d3', 0.19 - 0.14 * open)
  glow(430 + 12 * cos(t * 0.18), 377, 80, 27, '#abb9a1', 0.09)
}
const headland = new Path2D(
  'M0 0H1024V512H0V308L489 300 577 298 597 298 614 296 621 293 610 289 605 287 596 279 590 276 585 273 579 275 575 274 563 265 550 261 538 258 525 252 500 251 0 185Z',
)
function yacht(x, y, k, t, phase, backlit, alpha) {
  ctx.save()
  ctx.globalAlpha = alpha
  const bob = sin(2.07 * t + phase) * 0.52 + 0.23 * sin(3.5 * t + phase)
  ctx.translate(x, y + k * bob)
  ctx.scale(k, k)
  for (let i = 0; i < 44; i++) {
    const v = (i / 44 + t * 0.35) % 1
    const x = -10 - v * 42
    line(
      x,
      1 + v * 2 + sin(i) * v,
      x - 1 - v * 5,
      1.4 + v * 2 + sin(i) * v,
      '#ffe5ae' + (Math.round(80 * (1 - v)) + 256).toString(16).slice(1),
      0.5,
    )
  }
  for (let i = 0; i < 29; i++) {
    const x = sin(i * 2 + t * 2) * 3 + cos(t * 2.7 + i) * 1.5
    ctx.save()
    ctx.globalAlpha *= 0.45 * (1 - i / 29) * (0.6 + 0.4 * sin(t * 3 + i))
    line(
      x - 9 + i * 0.18,
      3 + i * 0.94,
      x + 7 - i * 0.19,
      3 + i * 0.94,
      '#35272b',
      0.97,
    )
    line(x - 6, 3 + i * 0.94, x - 2, 3 + i * 0.94, '#efb365', 0.68)
    ctx.restore()
  }
  ctx.rotate(0.032 * sin(t * 1.52 + phase) - 0.025)
  const shade = backlit ? '#452d26' : '#624233'
  const sail = ctx.createLinearGradient(-14, 0, 12, 0)
  sail.addColorStop(0, backlit ? '#a4552b' : '#b66f3e')
  sail.addColorStop(0.58, backlit ? '#582f22' : '#754733')
  sail.addColorStop(1, '#eab473')
  line(-1, 0, -1, -42, shade, 0.91)
  line(-1, -40, 14, -3, shade, 0.33)
  line(-1, -39, -15, -3, shade, 0.32)
  const bend = 0.45 * sin(t * 1.2 + phase)
  path('M-2 -39Q' + (-4 + bend) + ' -23 -15 -7L-2 -8Z', sail, '#4b3025', 0.48)
  path('M0 -34Q7 -17 13 -6Q8 -7 0 -7Z', sail, '#754023', 0.45)
  line(-2, -38, -14.6, -7, '#ffcd85', 0.48)
  for (let i = 0; i < 4; i++)
    line(-3 - i * 2.4, -31 + i * 7, -2, -31 + i * 7, '#ffc68b52', 0.4)
  path('M-16 -4Q4 -2 17 -5L12 -.2L-11 0Z', '#30221f')
  path('M-8 -4L-6 -6H2L6 -3Z', shade)
  line(-14, -4, 17, -5, '#efb873', 0.47)
  line(-16, -0.1, 14, 0.2, '#f3d0a6', 0.77)
  path('M-1 -42l-5 ' + (1 + sin(t * 3 + phase) * 0.5) + 'L-1 -40Z', '#953e21')
  ctx.restore()
}
function boatPose(t, p, exit) {
  const shift = sin(t * 0.078) * 9.88
  if (exit?.returning) {
    const v = ease(exit.q)
    return {
      x: lerp(exit.x, 671 + shift, v),
      y: lerp(exit.y, 302.1, v),
      k: lerp(exit.k, 0.72, v),
      alpha: lerp(exit.alpha, 0.93, v),
    }
  }
  if (exit) {
    return {
      x: exit.x + 61 * exit.q,
      y: exit.y - 10 * exit.q,
      k: exit.k * (1 - 0.42 * exit.q),
      alpha: exit.alpha * (1 - ease((exit.q - 0.21) / 0.79)),
    }
  }
  const u = 1 - (1 - p) ** 1.38
  return {
    x: lerp(527, 671, u) + shift,
    y: 296.1 + 6 * u,
    k: 0.58 + 0.14 * u,
    alpha: ease(p / 0.23) * 0.93,
  }
}
function seaway(t, p, leaving, exit) {
  yacht(743 + sin(t * 0.078) * 13, 320, 1.06, t, 0, true, 1)
  if (p <= 0 && !exit) return
  ctx.save()
  ctx.clip(headland)
  const { x, y, k, alpha } = boatPose(t, p, exit)
  yacht(x, y, k, t, 2, false, alpha)
  ctx.restore()
}

// Both feet follow the slope. During each stance a foot stays on the ground
// while the hip passes over it. Solve the knee from hip and ankle positions.
const crest = x => 196 - (x - 600) * 0.225
function figure(x, y, k, t, distance, travel, face, coat, scarf) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(face * k, k)
  ctx.lineCap = 'round'
  const step = 5.4,
    phase = distance / step
  const hip = -8.75 + 0.48 * cos(phase * PI * 2) * travel
  const shoulder = hip - 5.45
  for (const side of [-1, 1]) {
    const r = (phase + (side + 1) / 2) % 2
    const stride = r < 1 ? 0.5 - r : ease(r - 1) * 2 - r + 0.5
    const dx = lerp(side * 1.32, stride * step, travel)
    const lift = r < 1 ? 0 : sin(PI * (r - 1)) * 1.74
    const ay = -0.48 - lift * travel - 0.225 * dx * face
    const h = ay - hip
    const l = Math.hypot(dx, h)
    const bend = sqrt(Math.max(0.01, 4.82 ** 2 - (l * l) / 4))
    const kneeX = dx / 2 + (bend * h) / l,
      kneeY = hip + h / 2 - (bend * dx) / l
    const ink = side === 1 ? '#412d27' : '#584138'
    line(0, hip, kneeX, kneeY, ink, 1.65)
    line(kneeX, kneeY, dx, ay, ink, 1.25)
    line(dx - 0.35, ay, dx + 1.1, ay, '#362625', 1.02)
  }
  ctx.translate(0, shoulder)
  ctx.rotate(0.08 * travel + 0.023 * sin(t * 1.35 + x))
  path('M-2 -.2 Q0 -1.3 1.8 .15 L2 3.6 L3 7.1Q0 7.8 -3.8 7L-2.3 4Z', coat)
  path('M-2 0Q-3.6 -.4 -3.45 1.8L-3.3 4.1L-1.9 4.5Z', '#47332a')
  line(0, -0.1, 0.15, -1.6, '#503528', 1.15)
  dot(0.35, -2.32, 1.47, 1.84, '#342a27')
  path(
    'M-1.19 -2Q-.65 -4.55 .79 -3.9L2 -2.45L2.15 -2.2L1.1 -2.3L.46 -1.65L-1.49 -1Z',
    '#382e29',
  )
  const arm = 2.9 * sin(PI * phase) * travel
  line(0.5, 0.4, 0.5 + arm * 0.31, 3.25, '#503930', 1.36)
  line(0.5 + arm * 0.31, 3.25, 1.3 + arm, 5.32, '#49342c', 1.14)
  line(-2.05, 0.17, -2.97, 5.6, '#ffba6087', 0.43)
  ctx.scale(face, 1)
  const flutter = sin(t * 4.1 + x * 0.5) * 0.86
  path(
    'M1.6 -.9Q-1 1 -4 -.8Q-7 ' +
      (-2.2 + flutter) +
      ' -10 ' +
      (-0.9 + flutter) +
      'Q-8.2 ' +
      (-3 + flutter) +
      ' -5.6 -2.2Q-2.5 -1.05 1.4 -2Z',
    scarf,
  )
  ctx.restore()
}
function ridge(t, p, leaving) {
  const x = 624
  path('M621 191L644 196L630 194L624 191Z', '#66311c55')
  figure(x, crest(x) + 0.2, 1.02, t, 0, 0, -1, '#3c302b', '#a93e1e')
  if (p <= 0) return
  const s = ease(p)
  const foot = 555 + 46 * s
  const walk = ease((1 - p) / 0.14)
  // Cover the lower body by the real crest until the climb is complete.
  ctx.save()
  ctx.clip(
    new Path2D(
      'M510 100H670V181L650 185L625 191L610 194L595 197L585 200L575 202L555 206L525 213L510 217Z',
    ),
  )
  const behind = 22 * (1 - ease(p / 0.79))
  figure(
    foot,
    crest(foot) + behind,
    0.82 + 0.12 * s,
    t,
    leaving ? 46 * (1 - s) : 46 * s,
    walk,
    leaving ? -1 : 1,
    '#644032',
    '#b85024',
  )
  ctx.restore()
  ctx.save()
  ctx.globalAlpha = ease((p - 0.65) / 0.35)
  path('M599 196L615 200L602 197Z', '#66311c58')
  ctx.restore()
  // Wind catches the sand after a footfall, never drawing a row of stamps.
  if (walk > 0)
    for (let n = 0; n < 12; n++) {
      const u = (t * 0.9 + seed(n)) % 1
      glow(
        foot - u * 19,
        crest(foot) + 1 - 2 * sin(PI * u),
        5 + u * 8,
        1 + u * 2,
        '#ffe5b2',
        0.095 * walk * sin(PI * u) * s,
      )
    }
}
function pin(x, y, scale, tint, brightness) {
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  glow(x, y, 28 * scale, 28 * scale, tint, 0.2 * brightness)
  glow(x, y, 11 * scale, 11 * scale, tint, 0.38 * brightness)
  glow(x, y, 4.6 * scale, 4.6 * scale, tint, 0.64 * brightness)
  glow(x, y, 0.94 * scale, 16 * scale, tint, 0.66 * brightness)
  glow(x, y, 12 * scale, 0.86 * scale, tint, 0.57 * brightness)
  ctx.globalAlpha = sat(brightness)
  dot(x, y, 1.6 * scale, 1.65 * scale, '#fffcee')
  ctx.restore()
}
function starlight(t, p, leaving, exit) {
  const dx = sin(t * 0.079) * 12,
    dy = cos(t * 0.112) * 5
  pin(337 + dx, 193 + dy, 1.13, '#ffe8b7', 0.84 + 0.14 * cos(t * 1.49))
  if (p === 0 && !exit) return
  if (exit && !exit.returning) p = exit.p
  const u = ease(p),
    light = ease(p / 0.22) * (1 - ease(exit?.q ?? 0))
  const pos = q => [188 + 193 * q + dx, 103 + 58 * q + 37 * sin(q * PI) + dy]
  const [x, y] = pos(u)
  if (!leaving)
    for (let i = 1; i <= 31; i++) {
      const a = i / 32,
        q = ease(p - 0.11 * a)
      const [sx, sy] = pos(q)
      ctx.save()
      ctx.globalAlpha = 0.63 * (1 - a) * sin(PI * p) ** 1.3
      dot(
        sx,
        sy + sin(i * 25.4) * a * 4,
        seed(i) * 0.86 + 0.32,
        0.78,
        '#e2f6ff',
      )
      ctx.restore()
    }
  pin(
    x,
    y,
    0.68 + 0.25 * u,
    '#b1dfff',
    light * (0.83 + 0.14 * sin(t * 1.75) + 0.16 * sin(p * PI)),
  )
}
