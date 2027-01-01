import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEclipse, observeEclipse } from '../eclipse'

const paint = vi.fn()
const clear = vi.fn()
vi.mock(import('../sunburst'), async importOriginal => ({
  ...(await importOriginal()),
  createSunburst: () => ({ paint, clear }),
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function mount(dark = false) {
  const track = document.createElement('span')
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 150, 150),
  )
  return { track, motion: createEclipse(track, canvas, dark) }
}

it('主题已改变但首帧尚未到来时，保持原有月球位置', () => {
  const { motion, track } = mount()
  motion.settle(true)
  expect(track.style.getPropertyValue('--eclipse-position')).toBe('0')
  vi.advanceTimersByTime(500)
  expect(motion.position).toBeGreaterThan(0.6)
  expect(motion.position).toBeLessThan(1)
})

it('合拢后立刻反向，沿原来的星轨退回，停稳后不再绘制', () => {
  const { motion } = mount()
  motion.settle(true)
  vi.advanceTimersByTime(960)
  const before = paint.mock.lastCall![0]
  motion.settle(false)
  vi.advanceTimersByTime(320)
  const [progress, outward] = paint.mock.lastCall!
  expect(outward).toBe(false)
  expect(progress).toBeLessThan(before)
  vi.advanceTimersByTime(2900)
  expect(motion.position).toBe(0)
  expect(clear).toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('露出月牙就开始收回星轨，拖回夜场后停止绘制', () => {
  const { motion } = mount(true)
  motion.drag(0.8)
  vi.advanceTimersByTime(260)
  expect(paint.mock.lastCall![1]).toBe(false)
  motion.drag(1)
  motion.settle(true)
  vi.advanceTimersByTime(400)
  expect(motion.position).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('减少动效时不启动动画帧', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const { motion } = mount()
  motion.settle(true)
  expect(motion.position).toBe(1)
  expect(paint).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('日轮合拢时通知天空，余光未散就离场也能停止订阅', () => {
  const { motion } = mount()
  const sky = vi.fn()
  const detach = observeEclipse(sky)
  try {
    motion.settle(true)
    expect(sky).toHaveBeenLastCalledWith(0, 0, true)
    vi.advanceTimersByTime(800)
    expect(
      sky.mock.calls.some(
        ([position, flash]) => position > 0.95 && flash > 0.85,
      ),
    ).toBe(true)
    expect(sky.mock.lastCall![2]).toBe(false)
    detach()
    sky.mockClear()
    vi.advanceTimersByTime(3000)
    expect(sky).not.toHaveBeenCalled()
  } finally {
    detach()
  }
})

it('开关滑动到一半卸载时，清除天空预览和边缘光', () => {
  const { motion } = mount()
  const sky = vi.fn()
  const detach = observeEclipse(sky)
  try {
    motion.settle(true)
    vi.advanceTimersByTime(400)
    motion.stop()
    expect(sky).toHaveBeenLastCalledWith(1, 0, false)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    detach()
  }
})
