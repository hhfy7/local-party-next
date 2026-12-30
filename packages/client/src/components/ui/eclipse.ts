import { createSunburst, eclipseFlash } from './sunburst'

const clamp = (x: number) => Math.max(0, Math.min(1, x))

// 场景只在挂载并跟随主题期间订阅，避免用 React 状态逐帧更新整间放映室。
type SkyListener = (position: number, flash: number, blending: boolean) => void
const skies = new Set<SkyListener>()
const intents = new Set<() => void>()
export function prepareEclipse() {
  for (const prepare of intents) prepare()
}
export function observeEclipse(listener: SkyListener, prepare?: () => void) {
  if (prepare) intents.add(prepare)
  skies.add(listener)
  return () => {
    skies.delete(listener)
    if (prepare) intents.delete(prepare)
  }
}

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
  let committed = position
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
  let dragging = false

  function syncSky() {
    const flash = target ? eclipseFlash(spread, position) : 0
    for (const update of skies) update(position, flash, dragging || !!slide)
  }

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
    syncSky()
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
      dragging = true
      slide = null
      move(value)
      start()
      syncSky()
    },
    settle(night: boolean) {
      dragging = false
      const to = Number(night)
      committed = to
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
      syncSky()
    },
    stop() {
      // 候场的外观面板可能先于天空卸载，撤掉仍在播放的预览和余光。
      if (dragging || frame) {
        for (const update of skies) update(committed, 0, false)
      }
      stop()
    },
  }
}
