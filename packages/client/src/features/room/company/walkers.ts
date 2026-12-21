import type { Seat } from '../companyMotion'
import { type Ink, type DrawCompany, ease, lerp, seed } from './brushes'
const { sin, cos, PI, sqrt } = Math
export function walkers(
  { ctx, line, dot, glow, path }: Ink,
  breeze: (x: number) => number,
): DrawCompany {
  // Both feet follow the slope. During each stance a foot stays on the ground
  // while the hip passes over it. Solve the knee from hip and ankle positions.
  const crest = (x: number) => 196 - (x - 600) * 0.225
  function figure(
    x: number,
    y: number,
    k: number,
    t: number,
    distance: number,
    travel: number,
    face: number,
    coat: string,
    scarf: string,
    glance = 0,
  ) {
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
    ctx.rotate(-glance * 0.12 + 0.08 * travel + 0.023 * sin(t * 1.35 + x))
    path('M-2 -.2 Q0 -1.3 1.8 .15 L2 3.6 L3 7.1Q0 7.8 -3.8 7L-2.3 4Z', coat)
    path('M-2 0Q-3.6 -.4 -3.45 1.8L-3.3 4.1L-1.9 4.5Z', '#47332a')
    line(0, -0.1, 0.15, -1.6, '#503528', 1.15)
    ctx.save()
    ctx.translate(-glance * 1.5, 0)
    ctx.scale(1 - 0.4 * glance, 1)
    dot(0.35, -2.32, 1.47, 1.84, '#342a27')
    path(
      'M-1.19 -2Q-.65 -4.55 .79 -3.9L2 -2.45L2.15 -2.2L1.1 -2.3L.46 -1.65L-1.49 -1Z',
      '#382e29',
    )
    ctx.restore()
    const arm = 2.9 * sin(PI * phase) * travel
    line(0.5, 0.4, 0.5 + arm * 0.31, 3.25, '#503930', 1.36)
    line(0.5 + arm * 0.31, 3.25, 1.3 + arm, 5.32, '#49342c', 1.14)
    line(-2.05, 0.17, -2.97, 5.6, '#ffba6087', 0.43)
    ctx.scale(face, 1)
    const wind = breeze(x)
    const lift = Math.abs(wind)
    const length = -9 + (wind > 0 ? 22 : 7) * wind
    const f = sin(t * 5.3 + x * 0.13) * (0.76 + 1.25 * lift)
    const tip = 0.6 + f - 5 * lift + 2.4 * Math.exp(-((length / 4) ** 2))
    const mid = -1.6 + sin(t * 5.3 + x * 0.13 + 0.83) * (0.7 + lift) - 2 * lift
    path(
      'M1 -1Q-1 0 -3 -.5 Q' +
        length * 0.58 +
        ' ' +
        mid +
        ' ' +
        length +
        ' ' +
        tip +
        ' Q' +
        length * 0.65 +
        ' ' +
        (mid - 2.3) +
        ' -2 -2.4L1 -2Z',
      scarf,
    )
    ctx.restore()
  }
  function ridge(t: number, p: number, leaving: boolean) {
    const x = 633
    const glance = ease((p - 0.13) / 0.23) * (1 - ease((p - 0.72) / 0.25))
    path('M630 189L664 197L640 194L633 188Z', '#66311c55')
    figure(x, crest(x) + 0.2, 1.38, t, 0, 0, 1, '#372621', '#ab3115', glance)
    if (p <= 0) return
    const s = ease(p)
    const foot = 555 + 46 * s
    const walk = ease((1 - p) / 0.14)
    // Cover the lower body by the real crest until the climb is complete.
    ctx.save()
    ctx.clip(hillMask)
    const behind = 22.8 * (1 - ease(p / 0.64))
    figure(
      foot,
      crest(foot) + behind,
      1.18 + 0.1 * s,
      t,
      leaving ? 36 * (1 - s) : 36 * s,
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
  // The line follows the actual crest, including the shallower part near x=530.
  const slope = [
    248, 245, 242, 239, 236, 234, 231, 228, 226, 223, 221, 218, 216, 213, 211,
    209, 206, 204, 202, 200, 197, 195, 193, 191, 188, 186,
  ]
  function sandHeight(x: number) {
    const f = (x - 395) / 10,
      j = Math.floor(f)
    return lerp(slope[j]!, slope[j + 1]!, f - j)
  }
  const hillMask = new Path2D(
    'M395 120H645V186' +
      slope
        .map((y, i) => 'L' + (395 + i * 10) + ' ' + y)
        .reverse()
        .join('') +
      'Z',
  )
  const walkers = [
    // end of trail, height, distance, coat and scarf
    [557, 0.79, 34, '#47322d', '#953417'],
    [537, 0.68, 32, '#644337', '#8c5131'],
    [493, 0.62, 25, '#423330', '#8d4d2f'],
    [477, 0.53, 24, '#73513b', '#ab5521'],
    [442, 0.465, 21, '#563c33', '#a64021'],
  ] as const
  function caravan(t: number, seats: readonly Seat[]) {
    for (let j = 4; j >= 0; j--) {
      const { progress: p, leaving } = seats[j + 2]!
      if (!p) continue
      const [end, size, route, coat, scarf] = walkers[j]!
      const f = ease(p)
      const x = end - route * (1 - f)
      const ground = sandHeight(x)
      const height = size * (0.93 + 0.07 * f)
      const step = ease((1 - p) / 0.13)
      const distance = ((leaving ? 1 - f : f) * route) / height
      ctx.save()
      ctx.globalAlpha = 0.34 * ease((p - 0.56) / 0.35)
      path(
        'M' +
          (x - 2) +
          ' ' +
          ground +
          'l' +
          size * 18 +
          ' ' +
          size * 4 +
          'l' +
          -size * 13 +
          ' ' +
          -size * 4 +
          'Z',
        '#713a26',
      )
      ctx.restore()
      ctx.save()
      ctx.clip(hillMask)
      ctx.globalAlpha = 1 - j * 0.044
      figure(
        x,
        ground + 0.28 + (1 - ease(p / 0.75)) * size * 21,
        height,
        t,
        distance,
        step,
        leaving ? -1 : 1,
        coat,
        scarf,
      )
      ctx.restore()
      const puff = sin(((distance % 5.4) * PI) / 5.4)
      glow(x - puff * 6, ground, 12, 2, '#ffe3af', puff * step * 0.22 * f)
    }
    ridge(t, seats[1]!.progress, seats[1]!.leaving)
  }

  return caravan
}
