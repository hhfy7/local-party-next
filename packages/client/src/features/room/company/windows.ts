import { type Ink, type DrawCompany, brushes, ease, seed } from './brushes'
const { sin } = Math
// Paint the tree silhouettes, timber and windowpanes only at the two ends
// of the dimmer. Only the small cached tiles and smoke move each frame.
function cottage(size: number, phase: number, brightness: number) {
  const tile = document.createElement('canvas')
  tile.width = 104
  tile.height = 72
  const ink = tile.getContext('2d')!
  ink.scale(2, 2)
  const { ctx, path, fill, line, glow } = brushes(ink)
  function pine(x: number, y: number, h: number, shade: string, phase: number) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(h, h)
    line(0, 0, 0, -1, shade, 0.023)
    ctx.beginPath()
    for (let i = 0; i < 24; i++) {
      const side = i % 2 ? 1 : -1,
        w = (i + 7) * (0.004 + seed(phase + i) * 0.004) * side
      const a = -0.99 + i * 0.037
      ctx.moveTo(0, a)
      ctx.lineTo(w, a + 0.13)
      ctx.lineTo(0, a + 0.084)
      ctx.closePath()
    }
    ctx.fillStyle = shade
    ctx.fill()
    ctx.restore()
  }

  function cabin(
    x: number,
    y: number,
    scale: number,
    brightness: number,
    phase: number,
  ) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    const light = brightness
    glow(1, -1, 30, 8, '#12291f', 0.76)
    for (let i = 0; i < 6; i++)
      pine(
        -14 + i * 6,
        1,
        10 + seed(i + phase) * 14,
        '#24392ded',
        i * 25 + phase,
      )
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
    ] as const) {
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

  cabin(26, 29, size, brightness, phase)
  return tile
}

export function windows({ ctx, glow }: Ink): DrawCompany {
  const homes = [
    // Keep the main windows to the right of the room's selection controls.
    [649, 318, 1.16, 2],
    [759, 289, 1.02, 9],
    [518, 298, 0.61, 4],
    [638, 255, 0.54, 6],
    [482, 290, 0.45, 7],
    [706, 236, 0.43, 3],
    [604, 265, 0.52, 8],
  ] as const
  const tiles = homes.map(([x, y, size, phase]) => ({
    x,
    y,
    size,
    phase,
    dark: cottage(size, phase, 0),
    lit: cottage(size, phase, 1),
  }))
  return (t, seats) => {
    for (let i = tiles.length - 1; i >= 0; i--) {
      const { x, y, size, phase, dark, lit } = tiles[i]!
      const p = seats[i]!.progress
      // The nearest window is legible as the greeting appears. The
      // distant homes keep their stagger, even on a group arrival.
      const phaseIn = i === 1 ? 1 - (1 - p) ** 2.6 : p
      const warm = ease((phaseIn - 0.15) / 0.59)
      const light = warm * (0.96 + 0.04 * sin(1.7 * t + phase))
      ctx.save()
      ctx.translate(x, y)
      glow(0, 1, 45 * size, 8 * size, '#142e26', 0.72)
      if (i === 1 && p > 0) {
        const spill = ease(p / 0.39)
        glow(0, -1, 63, 25, '#ffb957', spill * 0.22)
        glow(-3, 3, 27, 4, '#ffbd5c', spill * 0.4)
      }
      if (i > 1) ctx.globalAlpha = 0.7
      ctx.drawImage(dark, -26, -29, 52, 36)
      if (light) {
        ctx.globalAlpha = light
        if (i < 2) glow(0, -5, 29 * size, 16 * size, '#ffaf39', 0.33)
        ctx.drawImage(lit, -26, -29, 52, 36)
        if (i < 2)
          for (let j = 0; j < 19; j++) {
            const u = (j / 19 + t * 0.067 + phase * 0.183) % 1
            glow(
              (phase > 4 ? 5.6 : -5.6) * size +
                u * u * 24 +
                1.9 * u * sin(u * 9 - t * 0.68),
              -16 * size - u * 32,
              1.3 + 8 * u,
              3 + 3 * u,
              '#ffe4bc',
              0.19 * (1 - u) * ease(u * 8),
            )
          }
      }
      ctx.globalAlpha = 1
      glow(
        7 * sin(0.28 * t + phase) + p * 23,
        -7,
        48 * size,
        16 * size,
        '#eae2bf',
        i > 1 ? 0.21 : 0.26 - 0.21 * warm,
      )
      ctx.restore()
    }
  }
}
