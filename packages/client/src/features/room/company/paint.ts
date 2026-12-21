import type { Landscape } from '../landscape'
import { brushes } from './brushes'
import { sails } from './sails'
import { stars } from './stars'
import { walkers } from './walkers'
import { windows } from './windows'

export function companyPaint(ctx: CanvasRenderingContext2D, scene: Landscape) {
  return { night: stars, dune: walkers, mountains: windows, coast: sails }[
    scene
  ](brushes(ctx))
}
