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

function start() {
  const view = render(<Player />)
  const player = view.getByRole('region')
  const slider = view.getByRole('slider')
  const video = player.querySelector('video')!
  Object.defineProperty(video, 'duration', { value: 30 })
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

it('拖动只预览，忽略其他指针，取消后迟到的松手不改变进度', () => {
  const { slider, writes } = start()
  const capture = vi.fn()
  Object.defineProperty(slider, 'setPointerCapture', { value: capture })
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 10),
  )
  const pointer = { pointerId: 5, isPrimary: true, button: 0, clientX: 50 }
  fireEvent.pointerDown(slider, pointer)
  expect(capture).toHaveBeenCalledWith(5)
  fireEvent.pointerMove(slider, { ...pointer, clientX: 60 })
  expect(slider).toHaveValue('18')
  fireEvent.pointerUp(slider, { ...pointer, pointerId: 6 })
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
