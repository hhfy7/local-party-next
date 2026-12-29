import { useEffect, useRef, type PointerEvent } from 'react'
import './ThemeSwitch.css'

type Drag = {
  id: number
  start: number
  travel: number
  position?: number
}

export function ThemeSwitch({
  dark,
  onToggle,
}: {
  dark: boolean
  onToggle: () => void
}) {
  const track = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const previous = useRef(dark)
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    if (previous.current === dark) return
    previous.current = dark
    const target = canvas.current
    if (
      !target?.getClientRects().length ||
      matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
        .matches
    )
      return
    return playEclipse(target, dark)
  }, [dark])

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    drag.current = null
    if (active.position === undefined) return
    event.currentTarget.style.removeProperty('transition')
    event.currentTarget.style.removeProperty('--eclipse-position')
    const nextDark = active.position >= 0.5
    if (event.type === 'pointerup' && nextDark !== dark) {
      onToggle()
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-label="夜场模式"
      aria-checked={dark}
      title={dark ? '切换到日场' : '切换到夜场'}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || !track.current) return
        const button = event.currentTarget
        button.setPointerCapture(event.pointerId)
        suppressClick.current = false
        const { width, height } = track.current.getBoundingClientRect()
        drag.current = {
          id: event.pointerId,
          start: event.clientX,
          travel: width - height,
        }
      }}
      onPointerMove={event => {
        const active = drag.current
        if (!active || active.id !== event.pointerId) return
        const delta = event.clientX - active.start
        if (active.position === undefined && Math.abs(delta) < 4) return
        suppressClick.current = true
        event.currentTarget.style.transition = 'none'
        active.position = Math.max(
          0,
          Math.min(1, Number(dark) + delta / active.travel),
        )
        event.currentTarget.style.setProperty(
          '--eclipse-position',
          String(active.position),
        )
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClick={event => {
        // 触屏拖动松手后有些浏览器还会派发 click。键盘操作始终有效。
        if (!suppressClick.current || event.detail === 0) onToggle()
      }}
      className="eclipse-switch"
    >
      <span ref={track} aria-hidden="true" className="eclipse-track">
        <span className="eclipse-sun">
          <canvas ref={canvas} width="480" height="480" />
        </span>
        <span className="eclipse-moon" />
      </span>
    </button>
  )
}

function playEclipse(canvas: HTMLCanvasElement, dark: boolean) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // 画布宽度为太阳直径的五倍。用太阳半径作绘制单位，原点放在日心。
  const center = canvas.width / 2
  const sun = center / 5
  ctx.setTransform(sun, 0, 0, sun, center, center)
  const duration = dark ? 2200 : 2350
  let start: number | undefined
  let frame: number

  // 各束火花从日轮不同位置切向喷出。保持每颗的速度、色差和偏角，避免逐帧闪烁。
  const colors = [
    '#fff9d4',
    '#ffdf93',
    '#ffc276',
    '#fc995e',
    '#f3765d',
    '#ec5268',
    '#be537e',
    '#926db9',
    '#8579d1',
    '#8296e4',
  ]
  const jets = [0.82, -0.14, 2.48, 3.81, 0.82]
  const sparks = Array.from({ length: 1200 }, (_, i) => ({
    angle: jets[i % jets.length]! + (Math.random() - 0.5) * 1.32,
    speed: 1.3 + Math.random() * 11,
    delay: Math.random() * 0.09,
    length: 0.08 + Math.random() * 0.36,
    tint: Math.random(),
  }))
  const glow = ctx.createRadialGradient(0, 0, 0.94, 0, 0, 1.7)
  glow.addColorStop(0, '#fffcf000')
  glow.addColorStop(0.08, '#fffcf0')
  glow.addColorStop(0.13, '#ffede596')
  glow.addColorStop(1, '#ffddcd00')
  const flash = ctx.createRadialGradient(1, 0, 0, 1, 0, 2)
  flash.addColorStop(0, '#fff')
  flash.addColorStop(0.1, '#ffdc9d')
  flash.addColorStop(0.4, '#ff9b504d')
  flash.addColorStop(1, '#ff7f2600')

  const stop = () => {
    cancelAnimationFrame(frame)
    ctx.clearRect(-5, -5, 10, 10)
  }

  const style = getComputedStyle(canvas)
  const draw = (now: number) => {
    if (!canvas.getClientRects().length) return stop()
    frame = requestAnimationFrame(draw)
    if (start === undefined) {
      // 拖动和点按的剩余行程不同，等月球接近日轮右缘再点亮。
      if (dark && Number(style.getPropertyValue('--eclipse-position')) < 0.8)
        return
      start = now
    }
    const elapsed = (now - start) / duration
    if (elapsed >= 1) return stop()

    const t = dark ? elapsed : 1 - elapsed
    ctx.clearRect(-5, -5, 10, 10)
    if (dark) {
      ctx.globalAlpha = Math.min(1, t * 9) * (1 - t)
      ctx.fillStyle = glow
      ctx.fillRect(-2, -2, 5, 4)
      ctx.globalAlpha = Math.max(0, 1 - Math.abs(t - 0.108) * 9)
      ctx.fillStyle = flash
      ctx.fillRect(-2, -2, 5, 4)
    }
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
    for (const spark of sparks) {
      const age = t - spark.delay
      if (age < 0) continue
      const radius = 1 + spark.speed * age
      if (radius > 5) continue
      const angle = spark.angle - Math.log(radius) * 1.7 - age * 2.6
      const x = Math.cos(angle)
      const y = Math.sin(angle)
      const length = spark.length * (1 - t * 0.85)
      const cooling = Math.max(0, age * (dark ? 15 : 12) + spark.tint * 4 - 1.8)
      ctx.strokeStyle =
        colors[Math.min(colors.length - 1, Math.floor(cooling))]!
      ctx.globalAlpha =
        Math.min(1, age * 35, 5 - radius, (1 - t) * 2.2) * (dark ? 1 : 0.74)
      ctx.lineWidth = (0.55 + spark.tint * 0.82) / sun
      ctx.beginPath()
      ctx.moveTo(radius * x, radius * y)
      ctx.lineTo(
        (radius - length * 0.4) * x - length * y,
        (radius - length * 0.4) * y + length * x,
      )
      ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
  }
  frame = requestAnimationFrame(draw)
  return stop
}
