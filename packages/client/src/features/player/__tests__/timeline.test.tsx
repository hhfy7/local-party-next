import { useRef } from 'react'
import { act, fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PlayerTimeline } from '../PlayerTimeline'

function Player({ canSeek = true }: { canSeek?: boolean }) {
  const player = useRef<HTMLDivElement>(null)
  const media = useRef<HTMLVideoElement>(null)
  return (
    <div ref={player} role="region" tabIndex={0}>
      <video ref={media} />
      <PlayerTimeline playerRef={player} mediaRef={media} canSeek={canSeek} />
    </div>
  )
}

function start(duration = 30) {
  const view = render(<Player />)
  const player = view.getByRole('region')
  const slider = view.getByRole('slider')
  const video = player.querySelector('video')!
  Object.defineProperty(video, 'duration', { value: duration })
  let time = 12
  const writes = vi.fn((next: number) => {
    time = next
  })
  Object.defineProperty(video, 'currentTime', { get: () => time, set: writes })
  fireEvent.durationChange(video)
  return { player, slider, video, writes, rerender: view.rerender }
}

it('换集清掉旧片方向键预览，房主交接后再松手不跳转', () => {
  const { player, slider, video, writes, rerender } = start()
  fireEvent.keyDown(player, { key: 'ArrowRight' })
  expect(slider).toHaveValue('17')
  fireEvent.emptied(video)
  fireEvent.durationChange(video)
  fireEvent.keyUp(player, { key: 'ArrowRight' })
  expect(writes).not.toHaveBeenCalled()
  expect(slider).toHaveValue('12')
  fireEvent.keyDown(player, { key: 'ArrowLeft' })
  rerender(<Player canSeek={false} />)
  fireEvent.keyUp(player, { key: 'ArrowLeft' })
  expect(player.querySelector('.player-scrub-time')).toBeNull()
  expect(writes).not.toHaveBeenCalled()
})

it('同时按住两个方向键，反向微调后在最后一次抬键时提交', () => {
  const { player, slider, writes } = start()
  fireEvent.keyDown(player, { key: 'ArrowRight' })
  fireEvent.keyDown(player, { key: 'ArrowRight', repeat: true })
  fireEvent.keyDown(player, { key: 'ArrowLeft' })
  fireEvent.keyUp(player, { key: 'ArrowRight' })
  expect(slider).toHaveValue('17')
  expect(writes).not.toHaveBeenCalled()
  fireEvent.keyUp(player, { key: 'ArrowLeft' })
  expect(writes).toHaveBeenCalledExactlyOnceWith(17)
})

it('失焦取消，丢失的抬键和后续重复事件不会提交；新手势可跳到边界', () => {
  const { slider, writes } = start()
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  expect(slider).toHaveValue('7')
  act(() => {
    window.dispatchEvent(new Event('blur'))
  })
  fireEvent.keyDown(slider, { key: 'ArrowLeft', repeat: true })
  fireEvent.keyUp(slider, { key: 'ArrowLeft' })
  expect(slider).toHaveValue('12')
  expect(writes).not.toHaveBeenCalled()
  fireEvent.keyDown(slider, { key: 'Home' })
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  expect(slider).toHaveValue('0')
  fireEvent.keyUp(slider, { key: 'Home' })
  fireEvent.keyUp(slider, { key: 'ArrowLeft' })
  expect(writes).toHaveBeenCalledExactlyOnceWith(0)
})

function touchTimeline(duration?: number) {
  const view = start(duration)
  const { slider } = view
  const capture = vi.fn()
  Object.defineProperty(slider, 'setPointerCapture', { value: capture })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 10),
  )
  const pointer = {
    pointerId: 5,
    isPrimary: true,
    button: 0,
    clientX: 50,
    pointerType: 'touch',
  }
  return { ...view, pointer, capture }
}

it('拖动只预览，忽略其他指针，取消后迟到的松手不改变进度', () => {
  const { slider, writes, pointer, capture } = touchTimeline()
  fireEvent.pointerDown(slider, pointer)
  expect(capture).toHaveBeenCalledWith(5)
  fireEvent.pointerMove(slider, { ...pointer, clientX: 60 })
  expect(slider).toHaveValue('18')
  // A mouse can also be primary while a touch is active.
  const mouse = { ...pointer, pointerId: 6, pointerType: 'mouse' }
  fireEvent.pointerDown(slider, mouse)
  fireEvent.pointerUp(slider, mouse)
  fireEvent.pointerCancel(slider, { ...pointer, pointerId: 6 })
  expect(slider).toHaveValue('18')
  expect(writes).not.toHaveBeenCalled()
  fireEvent.pointerCancel(slider, pointer)
  fireEvent.pointerUp(slider, pointer)
  expect(writes).not.toHaveBeenCalled()
  fireEvent.pointerDown(slider, pointer)
  fireEvent.pointerUp(slider, { ...pointer, clientX: 80 })
  expect(writes).toHaveBeenCalledExactlyOnceWith(24)
})

it('拖动中切到后台再回来，取消旧手势并允许重新拖动', () => {
  const { slider, pointer, writes } = touchTimeline()
  const hidden = vi.spyOn(document, 'hidden', 'get')
  try {
    fireEvent.pointerDown(slider, pointer)
    hidden.mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    expect(slider).toHaveValue('12')
    hidden.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    fireEvent.pointerUp(slider, pointer)
    expect(writes).not.toHaveBeenCalled()
    fireEvent.pointerDown(slider, pointer)
    fireEvent.pointerUp(slider, pointer)
    expect(writes).toHaveBeenCalledExactlyOnceWith(15)
  } finally {
    hidden.mockRestore()
  }
})

it('触屏连续前后拖动时，移动中的 input 和松手后精度不同的 change 都不额外跳转', () => {
  const { slider, video, pointer, writes } = touchTimeline(52.477211)
  const targets = [16, 41, 18, 36, 21]
  for (const [index, second] of targets.entries()) {
    const target = second + 0.25
    const end = { ...pointer, clientX: (100 * target) / video.duration }
    fireEvent.pointerDown(slider, pointer)
    fireEvent.pointerMove(slider, end)
    fireEvent.input(slider, { target: { value: String(second) } })
    expect(writes).toHaveBeenCalledTimes(index)
    fireEvent.pointerUp(slider, end)
    fireEvent.change(slider, { target: { value: String(target + 0.0000001) } })
    expect(writes).toHaveBeenCalledTimes(index + 1)
    expect(video.currentTime).toBeCloseTo(target, 6)
  }
})

it('换址清空媒体后旧手势不能定位新片，下一次拖到轨道外仍可回到片头', () => {
  const { slider, video, pointer, writes } = touchTimeline()
  fireEvent.pointerDown(slider, pointer)
  fireEvent.emptied(video)
  fireEvent.durationChange(video)
  fireEvent.pointerUp(slider, pointer)
  expect(writes).not.toHaveBeenCalled()
  fireEvent.pointerDown(slider, pointer)
  fireEvent.pointerUp(slider, { ...pointer, clientX: -5 })
  expect(writes).toHaveBeenCalledExactlyOnceWith(0)
})

it('没有指针手势时仍接受原生进度输入，连续微调各提交一次', () => {
  const { slider, writes } = start()
  fireEvent.input(slider, { target: { value: '12.2' } })
  fireEvent.input(slider, { target: { value: '12.3' } })
  expect(writes.mock.calls).toEqual([[12.2], [12.3]])
})

it('按键与拖动交替时取消旧预览，Escape 和带修饰键的快捷键不提交', () => {
  const { slider, writes } = start()
  fireEvent.keyDown(slider, { key: 'ArrowUp' })
  expect(slider).toHaveValue('17')
  fireEvent.pointerDown(slider, { isPrimary: false, button: 0 })
  fireEvent.keyUp(slider, { key: 'ArrowUp' })
  fireEvent.keyDown(slider, { key: 'End' })
  expect(slider).toHaveValue('30')
  fireEvent.keyDown(slider, { key: 'Escape' })
  fireEvent.keyUp(slider, { key: 'End' })
  fireEvent.keyDown(slider, { key: 'ArrowDown', metaKey: true })
  fireEvent.keyUp(slider, { key: 'ArrowDown' })
  expect(writes).not.toHaveBeenCalled()
  fireEvent.keyDown(slider, { key: 'ArrowDown' })
  fireEvent.keyUp(slider, { key: 'ArrowDown' })
  expect(writes).toHaveBeenCalledExactlyOnceWith(7)
})

it('拖动中 Esc、其他指针和原生触摸不抢进度，取消后重新拖动可定位', () => {
  const { slider, writes, pointer } = touchTimeline()
  const native = new Event('touchstart', { cancelable: true })
  slider.dispatchEvent(native)
  expect(native.defaultPrevented).toBe(true)
  fireEvent.pointerDown(slider, pointer)
  fireEvent.pointerMove(slider, { ...pointer, pointerId: 9, clientX: 80 })
  expect(slider).toHaveValue('15')
  fireEvent.keyDown(slider, { key: 'Escape' })
  fireEvent.pointerUp(slider, pointer)
  fireEvent.keyDown(slider, { key: 'Tab' })
  expect(slider).toHaveValue('12')
  expect(writes).not.toHaveBeenCalled()
  fireEvent.pointerDown(slider, pointer)
  fireEvent.pointerUp(slider, pointer)
  expect(writes).toHaveBeenCalledExactlyOnceWith(15)
})

it('没有可用时长时忽略键盘和读屏输入', () => {
  const { slider, writes } = start(Number.NaN)
  expect(slider).toBeDisabled()
  fireEvent.keyDown(slider, { key: 'ArrowRight' })
  fireEvent.keyUp(slider, { key: 'ArrowRight' })
  fireEvent.input(slider, { target: { value: '4' } })
  expect(writes).not.toHaveBeenCalled()
})

it('定位到原时刻不二次写入', () => {
  const { slider: other, writes: commits } = touchTimeline()
  fireEvent.input(other, { target: { value: '12' } })
  expect(commits).not.toHaveBeenCalled()
})
