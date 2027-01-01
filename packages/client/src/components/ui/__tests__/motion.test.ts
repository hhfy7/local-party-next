import { afterEach, expect, it, vi } from 'vitest'
import { playFeedback } from '../motion'

afterEach(() => vi.restoreAllMocks())

function cue() {
  const animation = { onfinish: null as (() => void) | null, cancel: vi.fn() }
  const element = Object.assign(document.createElement('span'), {
    animate: vi.fn(() => animation),
    getClientRects: () => [new DOMRect(0, 0, 20, 20)],
  })
  const start = () =>
    playFeedback(element, [{ opacity: 0 }, { opacity: 1 }], {
      delay: 80,
      duration: 200,
    })
  return { element, animation, start }
}

it('收起的面板和后台页面不补播提示，已开始的提示在退后台时撤销', () => {
  const { element, animation, start } = cue()
  element.setAttribute('inert', '')
  start()
  expect(element.animate).not.toHaveBeenCalled()
  element.removeAttribute('inert')
  start()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(animation.cancel).toHaveBeenCalledOnce()
  start()
  expect(element.animate).toHaveBeenCalledOnce()
})

it('自然结束和主动结束都释放监听，旧提示不会响应下一次页面切换', () => {
  const first = cue()
  const second = cue()
  first.start()
  first.animation.onfinish!()
  second.start()?.()
  document.dispatchEvent(new Event('visibilitychange'))
  expect(first.animation.cancel).not.toHaveBeenCalled()
  expect(second.animation.cancel).toHaveBeenCalledOnce()
})
