import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScreeningArt } from '@/features/room/ScreeningArt'
import * as landscape from '@/features/room/landscape'
import { Appearance } from '../Appearance'
import { initializeTheme, useTheme } from '../theme'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useTheme.setState(useTheme.getInitialState(), true)
  localStorage.removeItem('lp_theme')
  delete document.documentElement.dataset.theme
  document.documentElement.style.removeProperty('color-scheme')
})

function setup() {
  const system = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', (query: string) =>
    query.includes('prefers-color-scheme') ? system : { matches: false },
  )
  initializeTheme()
  render(<Appearance />)
  document
    .getElementById(
      screen
        .getByRole('button', { name: '外观' })
        .getAttribute('popovertarget')!,
    )!
    .showPopover()
  const switcher = screen.getByRole('switch', { name: '夜场模式' })
  const automatic = screen.getByRole('button', { name: '跟随系统' })
  const change = (dark: boolean) =>
    act(() => {
      system.matches = dark
      system.dispatchEvent(new Event('change'))
    })
  return { switcher, automatic, change }
}

it('夜场图加载慢或失败时保留日场，切回后不接受旧图，重试加载成功才撤下日场', () => {
  const { change } = setup()
  const { container } = render(<ScreeningArt entry />)
  const art = container.querySelector('.screening-art')!
  const day = art.querySelector('img[data-scene="day"]')!
  Object.defineProperty(day, 'naturalWidth', { value: 1200 })
  fireEvent.load(day)
  change(true)
  const old = art.querySelector('img[data-scene="night"]')!
  fireEvent.error(old)
  expect(day).toBeInTheDocument()
  expect(art).toHaveAttribute('data-exposure', 'day')
  change(false)
  fireEvent.load(old)
  expect(art).toHaveAttribute('data-exposure', 'day')
  change(true)
  fireEvent.load(art.querySelector('img[data-scene="night"]')!)
  expect(art).toHaveAttribute('data-exposure', 'night')
  expect(day).not.toBeInTheDocument()
})

it('候场空闲后停止，点按钮不唤醒背景，切到后台立即撤销互动和未执行的帧', () => {
  vi.useFakeTimers()
  const { container } = render(
    <main>
      <ScreeningArt entry />
      <button>入房</button>
    </main>,
  )
  const panel = screen.getByRole('main')
  const art = container.querySelector('.screening-art')!
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  )
  vi.advanceTimersByTime(16000)
  expect(art).toHaveAttribute('data-resting')
  fireEvent.click(screen.getByText('入房'))
  expect(art).toHaveAttribute('data-resting')
  fireEvent.click(panel, { clientX: 100, clientY: 120 })
  expect(art).not.toHaveAttribute('data-resting')
  expect(panel).toHaveAttribute('data-steering')
  fireEvent.pointerMove(panel, {
    pointerType: 'mouse',
    clientX: 300,
    clientY: 250,
  })
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(art).toHaveAttribute('data-motion', 'false')
  vi.advanceTimersByTime(100)
  expect(panel).not.toHaveAttribute('data-steering')
  hidden.mockReturnValue(false)
  fireEvent(document, new Event('visibilitychange'))
  expect(art).toHaveAttribute('data-motion', 'true')
  expect(panel).not.toHaveAttribute('data-steering')
})

it('读取已保存的外观，开启跟随后同步系统，关闭后保留当前外观', () => {
  localStorage.setItem('lp_theme', 'dark')
  const { switcher, automatic, change } = setup()
  expect(switcher).toBeChecked()
  expect(automatic).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(automatic)
  expect(switcher).not.toBeChecked()
  expect(document.documentElement.style.colorScheme).toBe('light')
  change(true)
  expect(switcher).toBeChecked()
  fireEvent.click(automatic)
  change(false)
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('lp_theme')).toBe('dark')
})

it('浏览器拒绝存储时仍可手动切换，系统变化不覆盖当页选择', () => {
  const deny = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny)
  const { switcher, automatic, change } = setup()
  expect(automatic).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(switcher)
  change(false)
  expect(switcher).toBeChecked()
  expect(automatic).toHaveAttribute('aria-pressed', 'false')
  expect(document.documentElement.style.colorScheme).toBe('dark')
})

it('跨过中点才提交拖动，中途取消和第二根手指不切换，合成 click 不重复切换，键盘仍然可用', () => {
  const { switcher } = setup()
  const { container } = render(
    <main className="cinema-home">
      <ScreeningArt entry />
    </main>,
  )
  const home = screen.getByRole('main')
  Object.defineProperty(switcher, 'setPointerCapture', { value: vi.fn() })
  vi.spyOn(
    switcher.firstElementChild!,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 60, 20))
  const pointer = {
    pointerId: 5,
    button: 0,
    isPrimary: true,
    clientX: 10,
    pointerType: 'touch',
  }
  const end = { ...pointer, clientX: 50 }
  fireEvent.pointerDown(switcher, pointer)
  fireEvent.pointerMove(switcher, { ...end, pointerId: 6 })
  fireEvent.pointerUp(switcher, { ...end, pointerId: 6 })
  fireEvent.pointerMove(switcher, end)
  expect(switcher).not.toBeChecked()
  expect(home).toHaveAttribute('data-sky-theme', 'dark')
  expect(container.querySelector('.scene-dusk')).toBeInTheDocument()
  fireEvent.pointerCancel(switcher, end)
  fireEvent.pointerUp(switcher, end)
  expect(home).not.toHaveAttribute('data-sky-theme')
  expect(container.querySelector('.scene-dusk')).toBeNull()
  expect(localStorage.getItem('lp_theme')).toBeNull()
  fireEvent.pointerDown(switcher, pointer)
  fireEvent.pointerMove(switcher, { ...pointer, clientX: 29 })
  fireEvent.pointerUp(switcher, pointer)
  expect(switcher).not.toBeChecked()
  fireEvent.pointerDown(switcher, pointer)
  fireEvent.pointerMove(switcher, { ...pointer, clientX: 30 })
  fireEvent.pointerUp(switcher, end)
  expect(switcher).toBeChecked()
  fireEvent.click(switcher, { detail: 1 })
  expect(switcher).toBeChecked()
  fireEvent.click(switcher, { detail: 0 })
  expect(switcher).not.toBeChecked()
  expect(localStorage.getItem('lp_theme')).toBe('light')
})

it('夜场按下时还没加载绘图模块也能响应，松手后休眠，控件和多指不误唤醒，卸载后不再绘制', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('Path2D', class {})
  const draw = vi.fn<(seconds: number, power: number) => void>()
  vi.spyOn(landscape, 'seascape').mockReturnValue(draw)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  useTheme.setState({ dark: true })
  const { container, unmount } = render(
    <main>
      <ScreeningArt entry />
      <input aria-label="昵称" />
    </main>,
  )
  const panel = screen.getByRole('main')
  vi.spyOn(
    container.querySelector('.scene-plane')!,
    'getBoundingClientRect',
  ).mockReturnValue(new DOMRect(0, 0, 600, 400))
  const touch = {
    pointerType: 'touch',
    pointerId: 1,
    isPrimary: true,
    clientX: 50,
    clientY: 45,
    buttons: 1,
  }
  fireEvent.pointerDown(panel, touch)
  await vi.dynamicImportSettled()
  vi.advanceTimersByTime(100)
  const initialPower = draw.mock.lastCall![1]
  expect(initialPower).toBeGreaterThan(0)
  vi.advanceTimersByTime(2000)
  expect(draw.mock.lastCall![1]).toBeGreaterThanOrEqual(initialPower)
  fireEvent.pointerCancel(panel, touch)
  vi.advanceTimersByTime(16000)
  expect(draw.mock.lastCall![1]).toBeLessThan(initialPower)
  draw.mockClear()
  fireEvent.pointerDown(screen.getByLabelText('昵称'), touch)
  fireEvent.pointerDown(panel, { ...touch, isPrimary: false, pointerId: 2 })
  fireEvent.click(panel, { detail: 1 })
  vi.advanceTimersByTime(80)
  expect(draw).not.toHaveBeenCalled()
  fireEvent.pointerDown(panel, touch)
  fireEvent.pointerUp(panel, touch)
  vi.advanceTimersByTime(80)
  expect(draw.mock.lastCall?.[1]).toBeGreaterThan(0)
  unmount()
  draw.mockClear()
  vi.advanceTimersByTime(1000)
  expect(draw).not.toHaveBeenCalled()
})
