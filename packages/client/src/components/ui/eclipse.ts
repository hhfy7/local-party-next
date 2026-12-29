import { createSunburst } from './sunburst'

const clamp = (x: number) => Math.max(0, Math.min(1, x))

// 月球和星轨共用一个时钟。按住时只预览遮挡，松手后从当前位置继续。
export function createEclipse(
  track: HTMLElement,
  canvas: HTMLCanvasElement,
  dark: boolean,
) {
  const reduced = matchMedia(
    '(prefers-reduced-motion: reduce), (forced-colors: active)',
  )
  let position = Number(dark)
  let fromNight = dark
  let spread = position
  let target = spread
  let slide: {
    from: number
    to: number
    start: number
    duration: number
    continuing: boolean
  } | null = null
  let burst: ReturnType<typeof createSunburst> | undefined
  let last = 0
  let frame = 0

  function move(value: number) {
    if (position === 0 || position === 1) fromNight = position === 1
    position = value
    // 太阳重新露出时先出现薄薄的红色月牙，直到月球移开才照亮月面。
    const shade = fromNight
      ? Math.pow(clamp(value / 0.63), 0.62)
      : clamp((value - 0.56) / 0.44)
    track.style.setProperty('--eclipse-position', String(value))
    track.style.setProperty('--shade', String(shade))
    target = Number(value >= (fromNight ? 0.96 : 0.63))
  }

  // aria-checked 会在首个动画帧之前改变，保留当前画面，避免月球先闪到终点。
  move(position)

  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    slide = null
    burst?.clear()
  }

  function tick(now: number) {
    const dt = Math.max(0, now - last)
    last = now
    if (slide) {
      const { from, to, start, duration } = slide
      const t = clamp((now - start) / duration)
      const eased = slide.continuing ? 1 - (1 - t) ** 1.65 : t * t * (3 - 2 * t)
      move(t === 1 ? to : from + (to - from) * eased)
      if (t === 1) slide = null
    }
    if (spread !== target) {
      spread = clamp(spread + dt / (target ? 2460 : -2540))
      if (spread === target) burst?.clear()
      else burst?.paint(spread, target === 1, position)
    }
    frame = slide || spread !== target ? requestAnimationFrame(tick) : 0
  }

  function start() {
    if (frame || (!slide && spread === target)) return
    const width = reduced.matches ? 0 : canvas.getBoundingClientRect().width
    if (!width) {
      if (slide) move(slide.to)
      spread = target
      stop()
      return
    }
    burst ??= createSunburst(canvas, width * devicePixelRatio)
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  return {
    get position() {
      return position
    },
    drag(value: number) {
      slide = null
      move(value)
      start()
    },
    settle(night: boolean) {
      const to = Number(night)
      const distance = Math.abs(to - position)
      if (distance) {
        slide = {
          from: position,
          to,
          start: performance.now(),
          duration: (night ? 760 : 1450) * Math.pow(distance, 0.85),
          // 拖动放手或中途反向时直接减速，不从静止重新加速。
          continuing: distance < 1 || (spread > 0 && spread < 1),
        }
      } else {
        slide = null
        move(to)
      }
      start()
    },
    stop,
  }
}
