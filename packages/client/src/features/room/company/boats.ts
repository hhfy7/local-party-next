import { brushes, type DrawCompany, ease } from './brushes'

// One shore light when waiting alone. Friends add boat lights, nearest
// first. All final positions sit on open water below the horizon (y=510).
const lights = [
  [516, 516, 1],
  [362, 526, 0.77],
  [276, 518, 0.57],
  [466, 538, 0.65],
  [211, 532, 0.58],
  [562, 525, 0.5],
] as const

export function boats(ctx: CanvasRenderingContext2D): DrawCompany {
  const { dot, glow } = brushes(ctx)
  return (time, seats) => {
    glow(818, 312, 32, 30, '#ffd083', 0.22)
    for (const [i, [left, top, size]] of lights.entries()) {
      const { progress, retreat } = seats[i + 1]!
      if (!progress) continue
      const t = time * (1.2 + 0.09 * i) + i * 3
      const x = left + (i % 2 ? -1 : 1) * 27 * (1 - ease(progress))
      const y = top + Math.sin(t) * 0.75
      const alpha = ease(progress / 0.4) * (1 - ease(retreat))
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(size, size)
      ctx.globalAlpha = alpha
      ctx.fillStyle = '#091935'
      ctx.beginPath()
      ctx.moveTo(-9, 2)
      ctx.lineTo(10, 2)
      ctx.lineTo(6, 5)
      ctx.lineTo(-6, 5)
      ctx.fill()
      glow(0, 0, 25, 24, '#ffb453', 0.48)
      glow(0, 0, 10, 10, '#ffcc75', 0.92)
      dot(0, 0, 2.6, 2.4, '#fff3c0')
      for (let j = 0; j < 4; j++) {
        ctx.globalAlpha = alpha * (0.56 - j * 0.11)
        dot(
          Math.sin(t + j) * 2,
          8 + j * 3,
          3 + Math.cos(t + j),
          0.85,
          '#ffd280',
        )
      }
      ctx.restore()
    }
  }
}
