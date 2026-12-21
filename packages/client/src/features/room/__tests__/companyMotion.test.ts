import { expect, it } from 'vitest'
import { ROOM_CAPACITY } from '@local-party/shared'
import { companyMotion } from '../companyMotion'

const scenes = ['night', 'coast', 'mountains', 'dune'] as const
const full = ROOM_CAPACITY - 1

it.each(scenes)('%s 初始满员直接呈现，在同一帧收到的新朋友依次入场', scene => {
  const group = companyMotion(scene, full)
  expect(group.seats).toHaveLength(ROOM_CAPACITY)
  expect(group.seats.every(s => s.progress === 1)).toBe(true)
  group.change(0, false)
  group.change(full, true)
  group.advance(0.35)
  expect(group.seats[1]!.progress).toBeGreaterThan(0)
  expect(group.seats.slice(2).every(s => s.progress === 0)).toBe(true)
  group.advance(9)
  expect(group.seats.every(s => s.progress === 1)).toBe(true)
  group.change(0, true)
  group.advance(0.15)
  expect(group.seats[1]).toMatchObject({ progress: 1, retreat: 0 })
  group.advance(8)
  expect(group.seats[0]!.progress).toBe(1)
  expect(
    group.seats.slice(1).every(s => s.progress === 0 && s.retreat === 0),
  ).toBe(true)
})

it.each(scenes)(
  '%s 增减其他同伴不中断已有进度，退场中途折返时位置连续',
  scene => {
    const group = companyMotion(scene, 0)
    group.change(1, true)
    group.advance(1)
    const first = { ...group.seats[1]! }
    group.change(full, true)
    group.change(1, true)
    expect(group.seats[1]).toEqual(first)
    group.advance(0.5)
    expect(group.seats[1]!.progress).toBeGreaterThan(first.progress)
    expect(group.seats.slice(2).every(s => s.progress === 0)).toBe(true)
    group.change(0, true)
    group.advance(0.3)
    const { progress, retreat } = group.seats[1]!
    group.change(1, true)
    expect(group.seats[1]).toMatchObject({ progress, retreat })
    group.advance(6)
    expect(group.seats[1]).toMatchObject({ progress: 1, retreat: 0 })
  },
)

it('最后一人离开后星光原地熄灭，船继续远航，不倒放入场', () => {
  for (const scene of ['night', 'coast'] as const) {
    const group = companyMotion(scene, 0)
    group.change(1, true)
    group.advance(2)
    const progress = group.seats[1]!.progress
    group.change(0, true)
    group.advance(1)
    expect(group.seats[1]!.progress).toBe(progress)
    expect(group.seats[1]!.retreat).toBeGreaterThan(0)
  }
})

it('限帧期间到达静置时限，直接停在最新名单，下次唤醒不再继续旧动作', () => {
  const group = companyMotion('coast', 0)
  group.change(full, true)
  group.advance(2)
  group.change(2, true)
  group.advance(0.5)
  expect(group.settle()).toBe(true)
  expect(group.seats).toEqual(companyMotion('coast', 2).seats)
  group.advance(1)
  expect(group.settle()).toBe(false)
})
