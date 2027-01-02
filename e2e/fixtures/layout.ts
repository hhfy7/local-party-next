import { expect } from '@playwright/test'

// Playwright returned 43.999996185302734 for a 44 CSS px target in CI #90.
// Keep the allowance smaller than a 1/64 px layout step, even at a shared edge.
export const pixelTolerance = 0.001

export function expectMinPx(actual: number, minimum: number, message?: string) {
  expect(actual, message).toBeGreaterThanOrEqual(minimum - pixelTolerance)
}

export function expectMaxPx(actual: number, maximum: number) {
  expect(actual).toBeLessThanOrEqual(maximum + pixelTolerance)
}

type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>

export function expectBelowOrRight(box: Box, reference: Box) {
  const horizontalGap = box.x - (reference.x + reference.width)
  const verticalGap = box.y - (reference.y + reference.height)
  expectMinPx(Math.max(horizontalGap, verticalGap), 0)
}

// Keep each coordinate visible in the diff and support expect.poll(...).toEqual(...).
export function nearBox(box: Box | null) {
  expect(box, 'Expected a visible reference box').not.toBeNull()
  return {
    x: expect.closeTo(box!.x, 3),
    y: expect.closeTo(box!.y, 3),
    width: expect.closeTo(box!.width, 3),
    height: expect.closeTo(box!.height, 3),
  }
}
