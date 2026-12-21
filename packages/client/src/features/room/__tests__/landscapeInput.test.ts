import { expect, it } from 'vitest'
import { landscapeInput } from '../landscapeInput'

it.each(['mountains', 'night', 'coast', 'dune'] as const)(
  '%s 按下即响应，按住不衰减，松开后停稳',
  scene => {
    const input = landscapeInput(scene)
    input.steer(640, 320, 1)
    input.advance(1 / 60, true)
    expect(input.state.power).toBeGreaterThan(0.25)
    input.advance(2, true)
    expect(input.state.power).toBeCloseTo(1)
    expect(input.state.age).toBe(0)
    for (let i = 0; i < 120; i++) input.advance(1 / 60, false)
    expect(input.state.power).toBeLessThan(0.001)
    expect(input.state.trail).toHaveLength(0)
  },
)

it('波峰有传播时间，远处的船不会同时摇动', () => {
  const wave = landscapeInput('coast')
  wave.steer(620, 320, 1)
  // The first visible ring is 11 artwork pixels from the touch.
  expect(wave.tide(631, 320)).toBeGreaterThan(0.8)
  expect(wave.tide(743, 325)).toBe(0)
  wave.advance(0.3, false)
  expect(wave.tide(743, 325)).toBe(0)
  wave.advance(0.3, false)
  expect(wave.tide(743, 325)).toBeGreaterThan(0.5)
  wave.advance(1.1, false)
  expect(wave.tide(743, 325)).toBe(0)
})

it('沙丘换向时新沙粒跟随新的风向，旧轨迹继续飘散', () => {
  const wind = landscapeInput('dune')
  wind.steer(446, 240, 1)
  wind.advance(0.08, true)
  wind.steer(610, 196, 1)
  wind.advance(0.24, true)
  expect(wind.breeze(633)).toBeGreaterThan(0.6)
  wind.steer(571, 208, 1)
  wind.advance(0.24, true)
  expect(wind.breeze(601)).toBeLessThan(-0.4)
  expect(wind.state.trail.map(z => z.dir)).toEqual([-1, 1, -1])
})

it('高频移动只留下有限的轨迹，进房可从原位置继续', () => {
  const wave = landscapeInput('coast')
  for (let i = 0; i < 200; i++) wave.steer(i, 140, 0.76)
  expect(wave.state.trail).toHaveLength(1)
  for (let i = 0; i < 25; i++) {
    wave.advance(0.05, false)
    wave.steer(100 + 32 * i, 380, 0.76)
  }
  expect(wave.state.trail).toHaveLength(12)
  const room = landscapeInput('coast', wave.state)
  expect(room.tide(868, 380)).toBe(wave.tide(868, 380))
  expect(room.state.toX).toBe(868)
  room.advance(2, false)
  expect(room.state.trail).toHaveLength(0)
})
