import { afterEach, expect, it, vi } from 'vitest'
import { presentDialog } from '../overlayMotion'

afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
})

function press(target: Element, x = 60, detail = 1, type = 'click') {
  return target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: 80,
      detail,
    }),
  )
}

function closeDialog(delay = 0) {
  vi.useFakeTimers()
  const dialog = document.createElement('dialog')
  const close = presentDialog(dialog)
  press(dialog)
  vi.advanceTimersByTime(delay)
  close()
}

it('关闭后原位连按既不抢焦点也不触发点击，等双击判定结束即可操作', () => {
  closeDialog()
  expect(press(document.body, 62, 0, 'pointerdown')).toBe(false)
  expect(press(document.body, 62, 1, 'mousedown')).toBe(false)
  expect(press(document.body, 62, 2)).toBe(false)
  vi.advanceTimersByTime(300)
  expect(press(document.body)).toBe(true)
})

it('键盘激活和其他位置的按下立即可用', () => {
  closeDialog()
  expect(press(document.body, 60, 0)).toBe(true)
  expect(press(document.body)).toBe(true)
  closeDialog()
  expect(press(document.body, 100, 0, 'pointerdown')).toBe(true)
  expect(press(document.body)).toBe(true)
})

it('异步操作完成后才关闭的面板不会延长双击判定', () => {
  closeDialog(400)
  expect(press(document.body)).toBe(true)
})

it('连续选择文件时，新对话框中同一位置的加入待播仍能立即点击', () => {
  closeDialog()
  const next = document.createElement('dialog')
  const button = document.createElement('button')
  next.append(button)
  document.body.append(next)
  const close = presentDialog(next)
  try {
    expect(press(button, 60, 0, 'pointerdown')).toBe(true)
    expect(press(button)).toBe(true)
  } finally {
    close()
    next.remove()
  }
  expect(press(document.body)).toBe(false)
})
