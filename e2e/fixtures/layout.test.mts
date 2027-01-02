import assert from 'node:assert/strict'
import test from 'node:test'
import { expect } from '@playwright/test'
import {
  expectBelowOrRight,
  expectMaxPx,
  expectMinPx,
  nearBox,
} from './layout.ts'

const measured = 43.999996185302734 // CI #90, subtitle retry at 320 × 568
const step = 1 / 64

await test('触控高度接受 44px 的浮点尾差，仍拒绝少一个布局单位的按钮', () => {
  expectMinPx(measured, 44)
  expectMinPx(48, 44)
  expectMaxPx(44, measured)
  assert.throws(() => expectMinPx(44 - step, 44))
  assert.throws(() => expectMaxPx(44 + step, 44))
})

await test('边缘相接与位置不变允许浮点尾差，实际重叠或移动仍失败', () => {
  const box = { x: 0, y: 0, width: 44, height: 44 }
  expectBelowOrRight({ ...box, y: measured }, box)
  expectBelowOrRight({ ...box, x: measured }, box)
  assert.throws(() => expectBelowOrRight({ ...box, y: 44 - step }, box))
  expect({ ...box, height: measured }).toEqual(nearBox(box))
  expect({ ...box, x: step }).not.toEqual(nearBox(box))
  assert.throws(() => nearBox(null))
})
