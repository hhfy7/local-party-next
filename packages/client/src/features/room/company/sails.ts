import type { Seat } from '../companyMotion'
import { type Ink, type DrawCompany, ease, lerp } from './brushes'
const { sin, cos } = Math
export function sails(
  { ctx, path, line, glow }: Ink,
  tide: (x: number, y: number) => number,
): DrawCompany {
  const headland = new Path2D(
    'M0 0H1024V512H0V308L489 300 577 298 597 298 614 296 621 293 610 289 605 287 596 279 590 276 585 273 579 275 575 274 563 265 550 261 538 258 525 252 500 251 0 185Z',
  )
  function yacht(
    x: number,
    y: number,
    k: number,
    t: number,
    phase: number,
    backlit: boolean,
    alpha: number,
  ) {
    ctx.save()
    ctx.globalAlpha = alpha
    const bob = sin(2.07 * t + phase) * 0.52 + 0.23 * sin(3.5 * t + phase)
    // Only a wave passing the hull can lift a sailboat.
    const wave = k > 0.5 ? tide(x, y) : 0
    ctx.translate(x, y + k * bob - wave * 3.7)
    ctx.scale(k, k)
    for (let i = 0; i < 24; i++) {
      const v = (i / 24 + t * 0.35) % 1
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
    for (let i = 0; i < 29 && k > 0.32; i++) {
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
    ctx.rotate(0.032 * sin(t * 1.52 + phase) - 0.025 + wave * 0.13)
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
    const edge = Math.exp(-(((x - 692) / 27) ** 2))
    if (edge > 0.01) {
      ctx.save()
      ctx.globalAlpha *= edge
      glow(-5, -22, 21, 27, '#ffb748', 0.63)
      line(-1, -38, -14, -7, '#fff6b3', 1.5)
      line(-14, -4, 16, -5, '#fff9cf', 1.3)
      ctx.restore()
    }
    path('M-1 -42l-5 ' + (1 + sin(t * 3 + phase) * 0.5) + 'L-1 -40Z', '#953e21')
    ctx.restore()
  }
  const fleet = [
    // distance to the sun, waterline and sail height break up the horizon
    [803, 296, 0.44, -1],
    [638, 293.5, 0.31, 1],
    [849, 292, 0.27, -1],
    [778, 291, 0.205, -1],
    [868, 290.5, 0.19, -1],
  ] as const
  function sunset(t: number, seats: readonly Seat[]) {
    ctx.save()
    ctx.clip(headland)
    for (let j = fleet.length - 1; j >= 0; j--) {
      const { progress: p, retreat: q } = seats[2 + j]!
      if (!p) continue
      const [x, y, k, dir] = fleet[j]!
      const approach = 1 - (1 - p) ** 1.75
      const scale = k * (0.56 + 0.44 * approach) * (1 - 0.44 * q)
      const offset = sin(t * (0.092 + j * 0.007) + j * 2) * 4.6
      const px =
        x +
        offset +
        dir * ((approach - 1) * (j === 1 ? 51 : 26 + 6 * j) + 19 * q)
      const py = lerp(289, y, approach) - 2 * q
      const a = ease(p / 0.62) * (1 - ease(q)) * (0.89 - 0.061 * j)
      ctx.save()
      ctx.translate(px, py)
      ctx.scale(dir, 1)
      yacht(0, 0, scale, t, 1.87 * j + 1, j % 2 === 1, a)
      ctx.restore()
    }
    ctx.restore()
    const { progress: p, retreat: q } = seats[1]!

    yacht(743 + sin(t * 0.078) * 13, 320, 1.06, t, 0, true, 1)
    if (!p) return
    ctx.save()
    ctx.clip(headland)
    const u = 1 - (1 - p) ** 1.38
    yacht(
      lerp(574, 688, u) + sin(t * 0.078) * 5 + 61 * q,
      296.1 + 6 * u - 10 * q,
      (0.65 + 0.13 * u) * (1 - 0.42 * q),
      t,
      2,
      false,
      ease(p / 0.11) * 0.93 * (1 - ease((q - 0.21) / 0.79)),
    )
    ctx.restore()
  }

  return sunset
}
