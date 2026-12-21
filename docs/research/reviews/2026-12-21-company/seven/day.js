// The light, headland and water are anchored to the original 1200 × 800 still.
// The flock lives in screen space, just as in the room's portrait crop.
const flock = [
  // across, down, wingspan, approach from, height of approach
  [0.391, 0.306, 1, 0, 0],
  [0.491, 0.376, 0.77, 0.99, 0.26],
  [0.595, 0.222, 0.435, 0.96, 0.05],
  [0.721, 0.138, 0.34, 0.88, 0.025],
  [0.657, 0.18, 0.292, 0.46, 0.09],
  [0.814, 0.17, 0.255, 1.01, 0.085],
  [0.872, 0.227, 0.204, 1.04, 0.315],
]
function gull(x, y, span, bank, t, i, alpha) {
  if (alpha < 0.001) return
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(span / 80, span / 80)
  ctx.rotate(bank)
  ctx.globalAlpha = alpha
  const near = i < 2
  // Alternate downstrokes with glides. The soft feather tips lag the wrist.
  const phase = t * (4.95 + i * 0.26) + i * 2.13
  const flap = 0.25 + 0.75 * ease(0.56 + 0.62 * cos(t * 1.26 + i * 1.31))
  const lift = sin(phase) * flap,
    tip = sin(phase - 0.7) * flap
  const upper = near ? '#fffef2' : '#204765'
  const lower = near ? '#c1d7e2' : '#17384f'
  if (near) {
    ctx.shadowColor = '#0b395c66'
    ctx.shadowOffsetY = span / 37
    ctx.shadowBlur = span * 0.055
  }
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    const wrist = -10 - 8 * lift + side * bank * 5
    const end = -4 - 15 * tip
    const reach = 40 - 4 * lift * lift
    const wing =
      'M1 2 Q13 ' +
      (wrist - 1) +
      ' 21 ' +
      wrist +
      ' Q28 ' +
      wrist +
      ' ' +
      reach +
      ' ' +
      end +
      ' Q26 ' +
      (wrist + 2) +
      ' 20 ' +
      (wrist + 5) +
      ' Q9 ' +
      (wrist + 9) +
      ' 2 6Z'
    path(wing, upper)
    ctx.shadowColor = 'transparent'
    path(
      'M3 5Q13 ' +
        (wrist + 6) +
        ' 21 ' +
        (wrist + 4) +
        ' Q13 ' +
        (wrist + 8) +
        ' 2 6Z',
      lower,
    )
    if (!near)
      path(
        'M13 ' +
          (wrist + 2) +
          'Q21 ' +
          (wrist - 3) +
          ' ' +
          reach +
          ' ' +
          end +
          'Q24 ' +
          (wrist - 1) +
          ' 13 ' +
          (wrist + 2),
        '#fff9dc91',
      )
    ctx.restore()
  }
  ctx.shadowColor = 'transparent'
  path('M-3 1Q0-6 3 1L2 6L6 10H-6L-2 6Z', upper)
  ctx.restore()
}
function summer(t, seats, view, air) {
  const { w, h, x: x0, y: y0 } = view
  ctx.save()
  ctx.translate(819, 312)
  ctx.rotate(air.beam)
  const fan = ctx.createLinearGradient(-435, 0, 0, 0)
  fan.addColorStop(0, '#ffed9100')
  fan.addColorStop(0.71, '#fff5b454')
  fan.addColorStop(1, '#fff49be6')
  ctx.globalAlpha = 0.52 + 0.16 * cos(t * 1.17) + air.light * 0.28
  path('M0 -2 L0 2 L-436 36 L-436 -36 Z', fan)
  ctx.restore()
  glow(819, 312, 46, 43, '#ffe19b', 0.68 + 0.18 * cos(t * 1.17))
  glow(819, 312, 10 + air.light * 6, 10 + air.light * 6, '#fff5b4', 0.89)
  // Thin flashes appear at different phases along the illuminated water.
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 137; i++) {
    const y = 519 + seed(i + 52) * 126
    const x = 213 + (seed(i) - 0.34) * 337 + sin(t * 0.58 + i) * 7
    if (x > 595 - (y - 510) * 1.7) continue
    const peak = Math.max(0, cos(t * (1.3 + 1.65 * seed(i * 7)) + i * 2.4)) ** 6
    if (peak < 0.015) continue
    ctx.globalAlpha = peak * (0.3 + seed(i) * 0.6)
    const s = 0.34 + seed(i * 6) * 0.85
    dot(x, y, 6 * s, 0.94 * s, '#fffac8')
    if (i % 6 === 1) {
      glow(x, y, 9, 9, '#fff6b4', 0.42)
      dot(x, y, 0.76 * s, 6 * s, '#fffdda')
    }
  }
  ctx.restore()
  const base = Math.max(w * 0.074, h * 0.088)
  for (let i = 6; i >= 0; i--) {
    const { p, q } = seats[i]
    if (p === 0) continue
    const [fx, fy, k, from, high] = flock[i]
    const a = 1 - (1 - p) ** 2.2
    const far = i > 1,
      phi = i * 2.35
    const sail = sin(t * 0.58 + phi) * 0.012
    const turn = cos(t * 0.58 + phi)
    const depth = far ? 0.13 : 0.98
    const toX = fx + air.dx * depth + sail + sin(t * 0.204 + phi) * 0.015
    const toY =
      fy +
      air.dy * depth +
      0.012 * sin(t * 0.83 + phi) +
      0.004 * cos(t * 1.84 + phi)
    const sweep = sin(p * PI)
    const x = x0 + w * (lerp(from, toX, a) + (far ? 0.13 : -0.27) * q * q)
    const y =
      y0 +
      h *
        (lerp(high, toY, a) -
          sweep * (far ? 0.029 : 0.073) -
          q * (far ? 0.12 : 0.26))
    const span =
      base *
      k *
      (far ? 1.02 + 0.34 * ease((1.5 - w / h) / 0.65) : 1) *
      (0.39 + 0.61 * a) *
      (1 - 0.66 * q)
    const opacity = ease(p / 0.24) * (1 - ease(q)) * (far ? 0.99 - 0.02 * i : 1)
    gull(
      x,
      y,
      span,
      turn * 0.085 +
        0.06 * sin(t * 1.14 + phi) -
        sweep * 0.32 +
        air.bank * depth +
        0.18 * q,
      t,
      i,
      opacity,
    )
  }
}
function seaBreeze() {
  let x = 0,
    y = 0,
    vx = 0,
    vy = 0,
    strength = 0,
    until = 0
  return {
    dx: 0,
    dy: 0,
    bank: 0,
    beam: 0,
    light: 0,
    steer(u, v, hover) {
      x = Math.min(0.82, Math.max(0.12, u)) - 0.39
      y = Math.min(0.57, Math.max(0.16, v)) - 0.31
      strength = hover ? 0.55 : 1
      until = hover ? 1.2 : 2.35
    },
    update(dt, view) {
      until = Math.max(0, until - dt)
      // Critically damped steering. Catch up quickly, then glide home more slowly.
      // Keep velocity through rapid changes of direction and variable frame times.
      const rate = until ? 16 : 5.8
      const decay = Math.exp(-rate * dt)
      const tx = until ? x : 0,
        ty = until ? y : 0
      const sx = (vx + rate * (this.dx - tx)) * dt
      const sy = (vy + rate * (this.dy - ty)) * dt
      this.dx = tx + (this.dx - tx + sx) * decay
      this.dy = ty + (this.dy - ty + sy) * decay
      vx = (vx - rate * sx) * decay
      vy = (vy - rate * sy) * decay
      this.bank = Math.max(-0.39, Math.min(0.39, vx * 0.32))
      this.light +=
        ((until ? strength : 0) - this.light) * (1 - Math.exp(-dt * 4))
      const horizontal = 819 - (view.x + view.w * (0.39 + this.dx))
      const vertical = 312 - (view.y + view.h * (0.31 + this.dy))
      const target = until
        ? Math.atan2(vertical, horizontal)
        : 0.072 * sin(t * 0.68)
      const delta = target - this.beam
      if (!until || Math.hypot(horizontal, vertical) > 24)
        this.beam +=
          Math.atan2(sin(delta), cos(delta)) *
          (1 - Math.exp(-dt * (until ? 8 : 3.3)))
    },
  }
}
