// @vitest-environment node
import { expect, it } from 'vitest'
import { landscapeInput } from '../landscapeInput'

it('晴海入夜按下即响应，按住不衰减，松开后停稳', () => {
  const input = landscapeInput()
  input.steer(640, 320, 1)
  input.advance(1 / 60, true)
  expect(input.state.power).toBeGreaterThan(0.25)
  input.advance(2, true)
  expect(input.state.power).toBeCloseTo(1)
  expect(input.state.age).toBe(0)
  for (let i = 0; i < 120; i++) input.advance(1 / 60, false)
  expect(input.state.power).toBeLessThan(0.001)
})

it('进房接续晴海入夜触点的位置和强度，松手后继续衰减', () => {
  const input = landscapeInput()
  input.steer(612, 320, 1)
  input.advance(0.15, true)
  input.steer(800, 180, 0.8)
  input.advance(0.02, true)
  const previous = { ...input.state }
  const room = landscapeInput(input.state)
  expect(room.state).toEqual(previous)
  room.advance(0.1, false)
  expect(room.state.x).toBeGreaterThan(previous.x)
  expect(room.state.y).toBeLessThan(previous.y)
  room.advance(2, false)
  expect(room.state.power).toBeLessThan(0.001)
})
