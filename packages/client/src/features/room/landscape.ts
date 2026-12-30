import { brushes, seed } from './company/brushes'

// The reflected moonlight narrows at the horizon. Keep the moving flecks
// inside the existing highlights and above the rising headland.
export function seascape(ctx: CanvasRenderingContext2D) {
  const { dot, glow } = brushes(ctx)
  const waves = Array.from({ length: 42 }, (_, i) => {
    const depth = seed(i) * 99
    return {
      x: 436 + (seed(i + 80) - 0.5) * (54 + depth * 0.66),
      y: 511 + depth,
      span: 1 + seed(i + 132) * 6,
    }
  })
  const sky = [
    [373, 87],
    [522, 134],
    [680, 104],
    [466, 245],
    [574, 50],
    [677, 217],
    [598, 284],
  ] as const
  return (t: number, power: number) => {
    ctx.save()
    for (const [i, [x, y]] of sky.entries()) {
      ctx.globalAlpha = 0.24 + 0.21 * Math.sin(i * 7 + t * (0.5 + seed(i)))
      dot(x, y, 1, 1, '#deebff')
    }
    for (const [i, wave] of waves.entries()) {
      const pulse = Math.sin(t * (0.8 + seed(i)) + i * 5.1)
      ctx.globalAlpha = 0.38 * pulse ** 4
      dot(wave.x + pulse * 3, wave.y, wave.span, 0.66, '#ffedc6')
    }
    ctx.globalAlpha = 1
    glow(
      818,
      312,
      62,
      62,
      '#ffb25a',
      0.12 + 0.055 * Math.sin(t * 1.12) + power * 0.48,
    )
    ctx.restore()
  }
}
