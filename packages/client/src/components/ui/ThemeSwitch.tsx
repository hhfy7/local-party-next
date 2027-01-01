import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import { createEclipse, prepareEclipse } from './eclipse'
import { setTheme, useDarkTheme, useTheme } from './theme'
import './theme-switch.css'

type Drag = {
  id: number
  start: number
  origin: number
  travel: number
  position?: number
}

export function ThemeSwitch() {
  const dark = useDarkTheme()
  function onToggle() {
    setTheme(useTheme.getState().dark ? 'light' : 'dark')
  }

  const track = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const motion = useRef<ReturnType<typeof createEclipse> | null>(null)
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)

  useLayoutEffect(() => {
    if (!track.current || !canvas.current) return
    if (!motion.current) {
      motion.current = createEclipse(track.current, canvas.current, dark)
    } else {
      motion.current.settle(dark)
    }
  }, [dark])

  useLayoutEffect(() => () => motion.current?.stop(), [])

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    drag.current = null
    if (active.position === undefined) return
    const nextDark = active.position >= 0.5
    if (event.type === 'pointerup' && nextDark !== dark) onToggle()
    else motion.current?.settle(dark)
  }

  return (
    <button
      type="button"
      role="switch"
      aria-label="夜场模式"
      aria-checked={dark}
      title={dark ? '切换到日场' : '切换到夜场'}
      onFocus={prepareEclipse}
      onPointerEnter={prepareEclipse}
      onPointerDown={event => {
        prepareEclipse()
        if (!event.isPrimary || event.button !== 0 || !track.current) return
        const button = event.currentTarget
        button.setPointerCapture(event.pointerId)
        suppressClick.current = false
        const { left, width, height } = track.current.getBoundingClientRect()
        const travel = width - height
        // 回弹中再次按下，从手指的位置接管，避免叠加上一手势的位移。
        const resting = motion.current?.position === Number(dark)
        const origin = resting
          ? Number(dark)
          : (event.clientX - left - height / 2) / travel
        drag.current = {
          id: event.pointerId,
          start: event.clientX,
          origin: Math.max(0, Math.min(1, origin)),
          travel,
        }
      }}
      onPointerMove={event => {
        const active = drag.current
        if (!active || active.id !== event.pointerId) return
        const delta = event.clientX - active.start
        if (active.position === undefined && Math.abs(delta) < 4) return
        suppressClick.current = true
        active.position = Math.max(
          0,
          Math.min(1, active.origin + delta / active.travel),
        )
        motion.current?.drag(active.position)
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
          <canvas ref={canvas} width="1" height="1" />
        </span>
        <span className="eclipse-moon" />
      </span>
    </button>
  )
}
