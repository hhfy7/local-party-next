import type { Seat } from '../companyMotion'
import { brushes, type DrawCompany, ease, sat, seed } from './brushes'
const { sin, cos, PI } = Math
export function stars(ctx: CanvasRenderingContext2D): DrawCompany {
  const { dot, glow } = brushes(ctx)
  function pin(
    x: number,
    y: number,
    scale: number,
    tint: string,
    brightness: number,
  ) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    glow(x, y, 28 * scale, 28 * scale, tint, 0.2 * brightness)
    glow(x, y, 11 * scale, 11 * scale, tint, 0.38 * brightness)
    glow(x, y, 4.6 * scale, 4.6 * scale, tint, 0.64 * brightness)
    glow(x, y, 0.94 * scale, 16 * scale, tint, 0.66 * brightness)
    glow(x, y, 12 * scale, 0.86 * scale, tint, 0.57 * brightness)
    ctx.globalAlpha = sat(brightness)
    dot(x, y, 1.8 * scale, 1.85 * scale, '#fffcee')
    ctx.restore()
  }
  function starlight(t: number, p: number, q: number) {
    const dx = sin(t * 0.079) * 12,
      dy = cos(t * 0.112) * 5
    const answer = ease((p - 0.36) / 0.42) * (1 - ease((p - 0.78) / 0.22))
    glow(337 + dx, 193 + dy, 38, 38, '#ffe4a1', 0.67 * answer * (1 - ease(q)))
    pin(337 + dx, 193 + dy, 1.13, '#ffe8b7', 0.84 + 0.14 * cos(t * 1.49))
    if (!p) return
    const u = ease(p),
      light = ease(p / 0.22) * (1 - ease(q))
    const pos = (q: number): [number, number] => [
      188 + 193 * q + dx,
      103 + 58 * q + 37 * sin(q * PI) + dy,
    ]
    const [x, y] = pos(u)
    if (!q && p < 1)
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
  const cluster = [
    [307, 132, 0.75, '#b6d4ff'],
    [423, 104, 0.61, '#ffdaa0'],
    [278, 172, 0.59, '#dfebff'],
    [475, 75, 0.53, '#a9ccff'],
    [352, 85, 0.48, '#fde4c2'],
  ] as const
  function eclipse(t: number, seats: readonly Seat[]) {
    for (const [j, [x, y, k, tint]] of cluster.entries()) {
      const { progress: p, retreat: q } = seats[j + 2]!
      if (!p) continue
      const amount = ease(p),
        phase = t * (1.06 + 0.13 * j) + j * 4
      const light =
        ease(p / 0.78) *
        (1 - ease(q)) *
        (0.79 + 0.16 * sin(phase) + 0.05 * cos(phase * 2))
      pin(
        x + 12 * sin(t * 0.079),
        y + 5 * cos(t * 0.112),
        k * (0.62 + 0.38 * amount + 0.19 * sin(PI * p) ** 3),
        tint,
        light,
      )
    }
    const { progress: p, retreat: q } = seats[1]!
    starlight(t, p, q)
  }

  return eclipse
}
