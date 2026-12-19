import {
  useCallback,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { useScreeningScene } from './screeningScenes'
import { ArrivalContext, useSceneHandoff, useSceneMotion } from './sceneMotion'
import './screening-art.css'

export interface SkyRef {
  respond: () => void
}

function Gull() {
  return (
    <svg viewBox="-40 -15 80 32" fill="currentColor">
      <path d="M0 2Q-19-14-40 1Q-22-6-1 6L-5 10H5L1 6Q22-6 40 1Q19-14 0 2Z" />
      <path d="M-2 5L-1-3L4-1L2 6Z" />
    </svg>
  )
}

function Seascape() {
  return (
    <>
      <div className="beacon">
        <span />
      </div>
      <svg
        className="distant-gulls"
        viewBox="0 0 1200 800"
        fill="none"
        stroke="#0b334f"
        strokeWidth="1.5"
      >
        <path d="M702 220q8-5 14 1q7-7 14-2M743 189q5-3 9 1q5-5 10-2M955 181q7-4 12 1q5-6 11-3" />
      </svg>
      <i className="sea-glint" />
      <i className="sea-glint" />
    </>
  )
}

export function ScreeningArt({
  entry = false,
  ref,
}: {
  entry?: boolean
  ref?: Ref<SkyRef> | undefined
}) {
  const scene = useScreeningScene()
  const moving = useSceneMotion()
  const { frame, image, lead } = useSceneHandoff(entry, scene.id, moving)
  const [shown, setShown] = useState(scene)
  const previous = useRef<HTMLImageElement>(null)
  const companion = useRef<HTMLDivElement>(null)
  const pulse = useRef<HTMLSpanElement>(null)
  const steer = useRef<((x: number, y: number, flash: boolean) => void) | null>(
    null,
  )
  const step = useRef(0)
  const together = useAppStore(
    s =>
      !entry &&
      s.users.some(
        u => !u.awaitingReceipt && u.clientId !== s.currentUser?.clientId,
      ),
  )
  const arrivals = useContext(ArrivalContext)
  const seen = useRef(arrivals)
  const seaside = scene.id === 'day'
  const night = scene.id === 'night'
  const trail = useRef<HTMLSpanElement>(null)
  const idle = useRef(0)
  // A room may wait for minutes. Pause the ambient CSS animations in place
  // after a full sweep, so new activity can resume them without a jump.
  const wake = useCallback(() => {
    const art = frame.current
    if (!art) return
    art.removeAttribute('data-resting')
    window.clearTimeout(idle.current)
    idle.current = window.setTimeout(() => {
      art.dataset.resting = ''
    }, 16_000)
  }, [frame])

  // Keep the old crop while the other image loads. No animation (or second
  // request) on first paint or on the handoff between the two routes.
  if (!moving && shown !== scene) setShown(scene)
  function reveal() {
    const old = previous.current
    if (!old?.animate) return setShown(scene)
    const fade = old.animate(
      { opacity: [1, 0] },
      { duration: 220, easing: 'ease-out', fill: 'forwards' },
    )
    fade.onfinish = () => {
      if (old === previous.current) setShown(scene)
    }
  }

  useImperativeHandle(
    ref,
    () => ({
      respond() {
        // This cue is connected only to the nickname field. Neither its value
        // nor any information from the password field is needed.
        const n = ++step.current
        steer.current?.(
          0.73 + 0.09 * Math.sin(n * 0.6),
          0.32 + 0.045 * Math.cos(n),
          false,
        )
      },
    }),
    [],
  )

  useLayoutEffect(() => {
    const friend = companion.current
    const fresh = arrivals !== seen.current && arrivals.length > 0
    seen.current = arrivals
    if (
      !fresh ||
      !moving ||
      !friend?.animate ||
      !friend.getClientRects().length
    )
      return
    wake()
    const flight = friend.animate(
      [
        { transform: 'translate(11cqw, -8cqh) scale(.38)', opacity: 0 },
        {
          transform: 'translate(3cqw, 1cqh) scale(.95)',
          opacity: 1,
          offset: 0.67,
        },
        { transform: 'none' },
      ],
      { duration: 760, easing: 'cubic-bezier(.22,.73,.23,1)' },
    )
    return () => flight.cancel()
  }, [arrivals, moving, wake])

  useLayoutEffect(() => {
    const screen = frame.current?.parentElement
    const sprite = lead.current
    const light = pulse.current
    if (!moving || !screen || !sprite || !light) return
    wake()
    let rest: number | undefined
    let raf = 0
    let flash: Animation | undefined
    let streak: Animation | undefined
    const returnHome = () => {
      sprite.style.removeProperty('transform')
      screen.removeAttribute('data-steering')
    }
    const move = (x: number, y: number, press: boolean) => {
      wake()
      const left = Math.min(0.91, Math.max(0.09, x))
      const top = Math.min(0.62, Math.max(0.11, y))
      if (press && trail.current?.animate) {
        const start = sprite.getBoundingClientRect()
        const box = screen.getBoundingClientRect()
        const dx = x * box.width + box.left - start.left
        const dy = y * box.height + box.top - start.top
        const length = Math.min(0.38 * box.width, Math.hypot(dx, dy))
        const line = trail.current
        line.style.left = x * 100 + '%'
        line.style.top = y * 100 + '%'
        line.style.width = length + 'px'
        line.style.rotate = Math.atan2(dy, dx) + 'rad'
        streak?.cancel()
        streak = line.animate(
          [
            { transform: 'translateX(-160%) scaleX(.2)', opacity: 0 },
            { transform: 'translateX(-100%)', opacity: 1, offset: 0.4 },
            { transform: 'translateX(-100%) scaleX(.35)', opacity: 0 },
          ],
          { duration: 520, easing: 'ease-out' },
        )
      }
      screen.dataset.steering = ''
      sprite.style.transform =
        'translate(' + left * 100 + 'cqw,' + top * 100 + 'cqh)'
      window.clearTimeout(rest)
      rest = window.setTimeout(returnHome, 1000)
      if (!press || !light.animate) return
      light.style.left = x * 100 + '%'
      light.style.top = y * 100 + '%'
      flash?.cancel()
      flash = light.animate(
        [
          { opacity: 0, transform: 'scale(.16)' },
          { opacity: 1, transform: 'scale(.8)', offset: 0.24 },
          { opacity: 0, transform: 'scale(1.6)' },
        ],
        { duration: 580, easing: 'ease-out' },
      )
    }
    steer.current = move
    const target = (event: MouseEvent) => {
      const press = event.type === 'click'
      if (
        !press &&
        ((event as PointerEvent).pointerType !== 'mouse' || event.buttons)
      )
        return
      if (
        !(event.target instanceof Element) ||
        event.target.closest(
          'button,input,a,select,textarea,summary,[role=button],dialog',
        ) ||
        screen.hasAttribute('data-dragging') ||
        event.defaultPrevented
      )
        return
      cancelAnimationFrame(raf)
      const respond = () => {
        const box = screen.getBoundingClientRect()
        if (box.width && box.height)
          move(
            (event.clientX - box.left) / box.width,
            (event.clientY - box.top) / box.height,
            press,
          )
      }
      if (press) respond()
      else raf = requestAnimationFrame(respond)
    }
    screen.addEventListener('pointermove', target)
    screen.addEventListener('click', target)
    return () => {
      screen.removeEventListener('pointermove', target)
      screen.removeEventListener('click', target)
      cancelAnimationFrame(raf)
      window.clearTimeout(rest)
      window.clearTimeout(idle.current)
      flash?.cancel()
      streak?.cancel()
      returnHome()
      steer.current = null
    }
  }, [moving, frame, lead, scene, wake])
  return (
    <div
      ref={frame}
      className="screening-art"
      data-scene={scene.id}
      data-motion={moving}
      aria-hidden="true"
    >
      <div ref={image} className="scene-plane">
        <img
          key={scene.id}
          src={scene.image}
          onLoad={reveal}
          onError={() => setShown(scene)}
          alt=""
          fetchPriority="high"
          className="lobby-still"
          draggable={false}
        />
        {seaside && <Seascape />}
        {night && (
          <>
            <i className="far-star" />
            <i className="far-star" />
            <i className="far-star" />
          </>
        )}
      </div>
      <div className="sky-lead" ref={lead}>
        <div className="sky-sprite">{seaside ? <Gull /> : <span />}</div>
      </div>
      {together && (
        <div className="sky-companion" ref={companion}>
          <div className="sky-sprite">{seaside ? <Gull /> : <span />}</div>
        </div>
      )}
      {night && <span className="sky-trail" ref={trail} />}
      <span className="sky-pulse" ref={pulse} />
      {shown !== scene && (
        <img
          key={scene.id}
          ref={previous}
          className="scene-previous"
          data-scene={shown.id}
          src={shown.image}
          alt=""
          draggable={false}
        />
      )}
    </div>
  )
}
