import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { useScreeningScene } from './screeningScenes'
import { useSceneHandoff, useSceneMotion } from './sceneMotion'
import { useCompanion } from './useCompanion'
import { burst, starWake } from './skyFeedback'
import './screening-art.css'

const hold = { click: 2200, hover: 1200, focus: 900, input: 900 }
type Cue = keyof typeof hold

export interface SkyRef {
  respond: (length: number, cue: 'focus' | 'input') => void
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

// Ninety specks in six small drifting groups on the photographic scenes.
const dust = Array.from({ length: 6 }, (_, n) => (
  <svg
    key={n}
    className="sky-dust"
    viewBox="0 0 200 160"
    style={{
      left: (n % 3) * 33 + '%',
      top: (n < 3 ? 0 : 46) + '%',
      animationDelay: -n * 2.3 + 's',
    }}
  >
    {Array.from({ length: 15 }, (_, i) => (
      <circle
        key={i}
        fill="#ffe19d"
        cx={(i * 71 + n * 57) % 200}
        cy={(i * 37 + n * 43) % 160}
        r={0.7 + (i % 4) * 0.5}
        opacity={0.4 + (i % 3) * 0.3}
      />
    ))}
  </svg>
))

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
  const pulses = useRef<HTMLDivElement>(null)
  const trace = useRef<HTMLDivElement>(null)
  const steer = useRef<((x: number, y: number, cue: Cue) => void) | null>(null)
  const together = useAppStore(
    s =>
      !entry &&
      s.users.some(
        u => !u.awaitingReceipt && u.clientId !== s.currentUser?.clientId,
      ),
  )
  const seaside = scene.id === 'day'
  const night = scene.id === 'night'
  const photo = !seaside && !night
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
      respond(length, cue) {
        // Only the nickname length reaches the sky, never the field contents.
        steer.current?.(
          0.68 + 0.22 * Math.min(1, length / 10),
          0.36 + 0.07 * Math.cos(length),
          cue,
        )
      },
    }),
    [],
  )

  const companion = useCompanion(moving, wake)

  useLayoutEffect(() => {
    const screen = frame.current?.parentElement
    const sprite = lead.current
    const light = pulses.current
    if (!moving || !screen || !sprite || !light) return
    wake()
    let rest: number | undefined
    let raf = 0
    const beam = screen.querySelector<HTMLElement>('.beacon span')
    const flock = sprite.querySelector<HTMLElement>('.sky-flock')
    const tail = trace.current && flock && starWake(trace.current, flock)
    let level: number | undefined
    let bearing = 0
    const returnHome = () => {
      sprite.style.removeProperty('transform')
      bearing = 0
      beam?.style.removeProperty('rotate')
      flock?.style.removeProperty('rotate')
      screen.removeAttribute('data-steering')
    }
    const move = (x: number, y: number, cue: Cue, bounds?: DOMRect) => {
      const left = Math.min(
        cue === 'focus' || cue === 'input' ? 0.9 : 0.82,
        Math.max(0.12, x),
      )
      const top = Math.min(0.57, Math.max(0.16, y))
      if (beam && flock) {
        // Aim at the moving bird in screen pixels even when the photo is
        // cropped. Read geometry before changing any of the transforms.
        const box = bounds ?? screen.getBoundingClientRect()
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
      if (!screen.hasAttribute('data-steering')) screen.dataset.steering = ''
      const point = 'translate(' + left * 100 + 'cqw,' + top * 100 + 'cqh)'
      sprite.style.transform = point
      tail?.follow(230)
      window.clearTimeout(rest)
      rest = window.setTimeout(() => {
        returnHome()
        tail?.follow(900)
      }, hold[cue])
      if (cue === 'click' || cue === 'focus')
        burst(light, x, y, night && cue === 'click')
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
            press ? 'click' : 'hover',
            box,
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
      tail?.stop()
      light.replaceChildren()
      returnHome()
      steer.current = null
    }
  }, [moving, frame, lead, scene, wake, night])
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
      {photo && dust}
      {night && moving && <div ref={trace} className="star-wake" />}
      <div className="sky-lead" ref={lead}>
        <div className="sky-flock">
          <div className="sky-sprite">{night ? <span /> : <Gull />}</div>
          {photo && (
            <div className="sky-sprite sky-wing">
              <Gull />
            </div>
          )}
          {together && (
            <div className="sky-companion" ref={companion}>
              <div className="sky-sprite">{night ? <span /> : <Gull />}</div>
            </div>
          )}
          {together && <span className="sky-visitors" />}
        </div>
      </div>
      <div ref={pulses} />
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
