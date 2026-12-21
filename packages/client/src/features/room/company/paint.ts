import type { Landscape } from '../landscape'
import { brushes } from './brushes'
import { sails } from './sails'
import { stars } from './stars'
import { walkers } from './walkers'
import { windows } from './windows'

export function companyPaint(
  ctx: CanvasRenderingContext2D,
  scene: Landscape,
  response: {
    tide: (x: number, y: number) => number
    breeze: (x: number) => number
  },
) {
  const ink = brushes(ctx)
  switch (scene) {
    case 'coast':
      return sails(ink, response.tide)
    case 'dune':
      return walkers(ink, response.breeze)
    case 'night':
      return stars(ink)
    case 'mountains':
      return windows(ink)
  }
}
