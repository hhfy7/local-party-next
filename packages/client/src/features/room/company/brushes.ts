import type { Seat } from '../companyMotion'

export type DrawCompany = (time: number, seats: readonly Seat[]) => void
export const sat = (x: number) => Math.min(1, Math.max(0, x))
export const ease = (x: number) => sat(x) ** 2 * (3 - 2 * sat(x))
export const seed = (i: number) =>
  (((Math.sin(i * 74.31 + 231) * 829.57) % 1) + 1) % 1

// All distances are measured in original still pixels. A single context is
// shared with the weather. Cache only the small, fixed palette of soft lights.
const lights = new Map<string, HTMLCanvasElement>()
export function brushes(ctx: CanvasRenderingContext2D) {
  function dot(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  function glow(
    x: number,
    y: number,
    w: number,
    h: number,
    tint: string,
    alpha: number,
  ) {
    if (alpha < 0.002) return
    let tile = lights.get(tint)
    if (!tile) {
      tile = document.createElement('canvas')
      tile.width = tile.height = 64
      const c = tile.getContext('2d')!
      const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
      g.addColorStop(0, tint)
      g.addColorStop(0.32, tint + '75')
      g.addColorStop(1, tint + '00')
      c.fillStyle = g
      c.fillRect(0, 0, 64, 64)
      lights.set(tint, tile)
    }
    const a = ctx.globalAlpha
    ctx.globalAlpha = a * sat(alpha)
    ctx.drawImage(tile, x - w, y - h, w * 2, h * 2)
    ctx.globalAlpha = a
  }
  return { ctx, dot, glow }
}
