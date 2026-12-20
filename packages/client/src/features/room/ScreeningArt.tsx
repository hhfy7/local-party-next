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
    <svg viewBox="-40 -20 80 40" fill="currentColor">
      <path d="M-3 2Q-13-12-22-10Q-29-10-40-3Q-25-8-20-5Q-9-1-2 6Z" />
      <path d="M3 2Q13-12 22-10Q29-10 40-3Q25-8 20-5Q9-1 2 6Z" />
      <path d="M-3 1Q0-6 3 1L2 6L6 10H-6L-2 6Z" />
    </svg>
  )
}

// Small clusters in the still's 1200 × 800 coordinate system. Animate the
// opacity of a whole cluster, without redrawing the landscape every frame.
function glitter(water: boolean) {
  const sites: [number, number][] = water
    ? [
        [74, 564],
        [157, 620],
        [227, 550],
        [316, 607],
        [397, 558],
        [479, 532],
      ]
    : [
        [125, 167],
        [225, 304],
        [320, 108],
        [541, 40],
        [814, 78],
        [958, 167],
        [1012, 334],
        [1118, 254],
      ]
  return sites.map(([cx, cy], n) => {
    const marks = Array.from({ length: water ? 14 : 10 }, (_, i) => {
      const phase = i * 2.4 + n
      const x = Math.round(80 + Math.sin(phase) * (75 - i * 3))
      const y = Math.round(80 + Math.cos(phase) * (water ? 9 + i : 55 - i))
      const r = i === 0 ? 6 : (i % 3) + 1
      const h = water && i ? 1 : r
      return `M${x - r} ${y}q${r} 0 ${r} -${h}q0 ${h} ${r} ${h}q-${r} 0 -${r} ${h}q0 -${h} -${r} -${h}Z`
    })
    return (
      <svg
        key={n}
        className="sky-glitter"
        viewBox="0 0 160 160"
        style={{
          left: (cx - 80) / 12 + '%',
          top: (cy - 80) / 8 + '%',
          animationDelay: -n * 1.7 + 's',
        }}
      >
        <path fill="currentColor" d={marks.join('')} />
      </svg>
    )
  })
}
const glints = glitter(true)
const stars = glitter(false)

function Seascape() {
  return (
    <>
      <div className="beacon">
        <span />
      </div>
      <div className="distant-gulls">
        <Gull />
        <Gull />
        <Gull />
        <Gull />
      </div>
      {glints}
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
        {
          transform: 'translate(56cqw, -3cqh) rotate(-16deg) scale(.3)',
          opacity: 0,
        },
        {
          transform: 'translate(25cqw, -13cqh) rotate(-10deg) scale(.64)',
          opacity: 1,
          offset: 0.36,
        },
        {
          transform: 'translate(6cqw, -7cqh) rotate(15deg) scale(.92)',
          offset: 0.72,
        },
        { transform: 'none', opacity: 1 },
      ],
      {
        id: 'companion-arrival',
        duration: 930,
        easing: 'cubic-bezier(.25,.52,.32,1)',
      },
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
    const beam = screen.querySelector<HTMLElement>('.beacon span')
    const flock = sprite.querySelector<HTMLElement>('.sky-flock')
    const traces = screen.querySelectorAll<HTMLElement>('.sky-trace')
    let level: number | undefined
    let bearing = 0
    const returnHome = () => {
      sprite.style.removeProperty('transform')
      traces.forEach(trace => trace.style.removeProperty('transform'))
      bearing = 0
      beam?.style.removeProperty('rotate')
      flock?.style.removeProperty('rotate')
      screen.removeAttribute('data-steering')
    }
    const move = (x: number, y: number, press: boolean) => {
      const left = Math.min(0.82, Math.max(0.12, x))
      const top = Math.min(0.57, Math.max(0.16, y))
      if (beam && flock) {
        // Aim at the moving bird in screen pixels even when the photo is
        // cropped. Read geometry before changing any of the transforms.
        const box = screen.getBoundingClientRect()
        const lamp = beam.parentElement!.getBoundingClientRect()
        const px = box.left + left * box.width
        const py = box.top + top * box.height
        const dx = px - sprite.getBoundingClientRect().left
        const horizontal = lamp.left + lamp.width / 2 - px
        const vertical = lamp.top + lamp.height / 2 - py
        // Keep the last bearing inside the light and turn by the short arc
        // when the pointer crosses the right-hand side of the lighthouse.
        if (Math.hypot(horizontal, vertical) > lamp.width / 2) {
          const angle = Math.atan2(vertical, horizontal) - bearing
          bearing += Math.atan2(Math.sin(angle), Math.cos(angle))
          beam.style.rotate = bearing + 'rad'
        }
        flock.style.rotate = Math.max(-23, Math.min(23, dx * 0.4)) + 'deg'
        window.clearTimeout(level)
        level = window.setTimeout(
          () => flock.style.removeProperty('rotate'),
          220,
        )
      }
      wake()
      screen.dataset.steering = ''
      const point = 'translate(' + left * 100 + 'cqw,' + top * 100 + 'cqh)'
      sprite.style.transform = point
      traces.forEach(trace => {
        trace.style.transform = point
      })
      window.clearTimeout(rest)
      rest = window.setTimeout(returnHome, 1000)
      if (!press || !light.animate) return
      const line = trail.current
      if (line?.animate) {
        line.style.left = x * 100 + '%'
        line.style.top = y * 100 + '%'
        streak?.cancel()
        streak = line.animate(
          [
            { transform: 'translate(16%, -25%) scaleX(.35)', opacity: 0 },
            { transform: 'none', opacity: 1, offset: 0.22 },
            { transform: 'translate(-26%, 20%) scaleX(.08)', opacity: 0 },
          ],
          { duration: 1080, easing: 'ease-out' },
        )
      }
      light.style.left = x * 100 + '%'
      light.style.top = y * 100 + '%'
      flash?.cancel()
      flash = light.animate(
        [
          { opacity: 0, transform: 'scale(.12)' },
          { opacity: 1, transform: 'scale(.42)', offset: 0.18 },
          { opacity: 0, transform: 'scale(1.2)' },
        ],
        { duration: 980, easing: 'ease-out' },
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
      window.clearTimeout(level)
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
            {stars}
            <div className="eclipse-rim">
              <i />
            </div>
          </>
        )}
      </div>
      {night && moving && (
        <div className="star-wake">
          {[1, 2, 3, 4, 5].map(n => (
            <span
              className="sky-trace"
              key={n}
              style={{
                transitionDuration: 230 + n * 70 + 'ms',
                opacity: (6 - n) * 0.13,
              }}
            >
              <i />
            </span>
          ))}
        </div>
      )}
      <div className="sky-lead" ref={lead}>
        <div className="sky-flock">
          <div className="sky-sprite">{seaside ? <Gull /> : <span />}</div>
          {together && (
            <div className="sky-companion" ref={companion}>
              <div className="sky-sprite">{seaside ? <Gull /> : <span />}</div>
            </div>
          )}
        </div>
      </div>
      {night && (
        <span className="sky-trail" ref={trail}>
          <i />
        </span>
      )}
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
