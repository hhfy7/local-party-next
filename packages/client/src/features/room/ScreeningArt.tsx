import {
  useCallback,
  useContext,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import { landscapeMotion } from './landscapeMotion'
import { useSkyTransition } from './useSkyTransition'
import { scenes, useScene, useScreeningScene } from './screeningScenes'
import { ArrivalContext, useSceneHandoff, useSceneMotion } from './sceneMotion'
import { Gull, GullSeat } from './GullSeat'
import { burst } from './skyFeedback'
import './screening-art.css'

const hold = { click: 2200, hover: 1200, focus: 900, input: 900 }
type Cue = keyof typeof hold

export interface SkyRef {
  respond: (length: number, cue: 'focus' | 'input') => void
}

// Small clusters in the still's 1200 × 800 coordinate system. Animate the
// opacity of a whole cluster, without redrawing the landscape every frame.
function glitter() {
  const sites: [number, number][] = [
    [74, 564],
    [157, 620],
    [227, 550],
    [316, 607],
    [397, 558],
    [479, 532],
  ]
  return sites.map(([cx, cy], n) => {
    const marks = Array.from({ length: 14 }, (_, i) => {
      const phase = i * 2.4 + n
      const x = Math.round(80 + Math.sin(phase) * (75 - i * 3))
      const y = Math.round(80 + Math.cos(phase) * (9 + i))
      const r = i === 0 ? 6 : (i % 3) + 1
      const h = i ? 1 : r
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
const glints = glitter()

function Seascape() {
  // Keep the timing stable across pointer and presence updates.
  const [delays] = useState(() => {
    const first = 0.8 + Math.random() * 1.2
    const pair = 7.5 + Math.random() * 4
    return [first, pair, pair + 1.15 + Math.random() * 0.65]
  })
  return (
    <>
      <div className="beacon">
        <span />
      </div>
      {glints}
      <div className="sky-meteor">
        {delays.map((delay, index) => (
          <span key={index} style={{ animationDelay: delay + 's' }} />
        ))}
      </div>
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
  const { frame, image, lead, progress } = useSceneHandoff(
    entry,
    scene.id,
    moving,
  )
  const [shown, setShown] = useState(scene)
  const automatic = useScene(s => s.scene === null)
  const { previous, glow, blending } = useSkyTransition(
    moving && automatic,
    scene,
    shown,
  )
  const overlay = blending
    ? scenes[scene.id === 'night' ? 0 : 1]
    : shown !== scene
      ? shown
      : null
  const pulses = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const steer = useRef<
    ((x: number, y: number, cue: Cue, bounds?: DOMRect) => void) | null
  >(null)
  const seaside = scene.id === 'day'
  const night = scene.id === 'night'
  const { count, arrivals } = useContext(ArrivalContext)
  const landscapeRef = useRef<ReturnType<typeof landscapeMotion> | null>(null)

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
    if (blending || !old?.animate) return setShown(scene)
    const fade = old.animate(
      { opacity: [1, 0] },
      {
        duration: seaside ? 220 : 460,
        easing: seaside ? 'ease-out' : 'ease-in-out',
        fill: 'forwards',
      },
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

  useLayoutEffect(() => {
    const screen = frame.current?.parentElement
    const sprite = lead.current
    const light = pulses.current
    if (!moving || !screen || !sprite || !light) return
    wake()
    let rest: number | undefined

    const beam = screen.querySelector<HTMLElement>('.beacon span')
    const flock = sprite.querySelector<HTMLElement>('.sky-flock')
    const distant = screen.querySelector<HTMLElement>('.distant-gulls')

    let level: number | undefined
    let bearing = 0
    const returnHome = () => {
      sprite.style.removeProperty('transform')
      bearing = 0
      beam?.style.removeProperty('rotate')
      flock?.style.removeProperty('rotate')
      distant?.style.removeProperty('translate')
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
      if (distant?.childElementCount)
        distant.style.translate =
          (left - 0.39) * 10 + 'cqw ' + (top - 0.31) * 9 + 'cqh'
      const point = 'translate(' + left * 100 + 'cqw,' + top * 100 + 'cqh)'
      sprite.style.transform = point

      window.clearTimeout(rest)
      rest = window.setTimeout(returnHome, hold[cue])
      if (cue === 'click' || cue === 'focus') burst(light, x, y)
    }
    steer.current = move
    return () => {
      window.clearTimeout(rest)
      window.clearTimeout(level)
      window.clearTimeout(idle.current)

      light.replaceChildren()
      returnHome()
      steer.current = null
    }
  }, [moving, frame, lead, scene, wake])
  useLayoutEffect(() => {
    const art = frame.current
    const screen = art?.parentElement
    if (!art || !screen) return
    const landscape =
      scene.id !== 'day' && canvas.current
        ? landscapeMotion(
            art,
            canvas.current,
            scene.id,
            progress,
            moving,
            entry,
          )
        : undefined
    landscapeRef.current = landscape ?? null
    if (!moving)
      return () => {
        landscape?.stop()
        landscapeRef.current = null
      }
    if (landscape) {
      // Nickname feedback is limited to the already-lit part of the scene.
      steer.current = (x, y, cue) =>
        landscape.move(
          x,
          night ? 0.19 + (x - 0.68) * 1.6 : y,
          cue === 'focus' ? 0.58 : 0.38,
        )
    }
    let raf = 0
    let active: number | undefined
    function release(event: PointerEvent) {
      if (active !== event.pointerId) return
      active = undefined
      landscape?.hold(false)
    }
    const target = (event: MouseEvent) => {
      const press = event.type === 'click'
      const down = event.type === 'pointerdown'
      const pointer = event as PointerEvent
      if (
        !press &&
        !(
          (pointer.pointerType === 'mouse' && !event.buttons) ||
          event.buttons === 1
        )
      )
        return
      if (landscape) {
        // Native taps already respond on pointerdown. Do not spawn a
        // second wave from the compatibility click after a drag.
        if (press && event.detail !== 0) return
        if (!press && active !== undefined && pointer.pointerId !== active)
          return
        if (down && !pointer.isPrimary) return
        if (!down && !press && pointer.buttons && active === undefined) return
      }
      if (
        !(event.target instanceof Element) ||
        event.target.closest(
          'button,input,a,select,textarea,summary,[role=button],dialog',
        ) ||
        screen.hasAttribute('data-dragging') ||
        event.defaultPrevented
      )
        return
      if (down && landscape) {
        active = pointer.pointerId
        landscape.hold(true)
        if (event.isTrusted) screen.setPointerCapture(active)
      }
      cancelAnimationFrame(raf)
      const respond = () => {
        const box = (seaside ? screen : image.current)?.getBoundingClientRect()
        if (!box?.width || !box.height) return
        const x = (event.clientX - box.left) / box.width
        const y = (event.clientY - box.top) / box.height
        if (landscape) landscape.move(x, y, press || event.buttons ? 1 : 0.76)
        else steer.current?.(x, y, press ? 'click' : 'hover', box)
      }
      if (press || down) respond()
      else raf = requestAnimationFrame(respond)
    }
    screen.addEventListener('pointermove', target)
    screen.addEventListener('click', target)
    if (landscape) {
      screen.addEventListener('pointerdown', target)
      screen.addEventListener('pointerup', release)
      screen.addEventListener('pointercancel', release)
      screen.addEventListener('lostpointercapture', release)
    }
    return () => {
      screen.removeEventListener('pointermove', target)
      screen.removeEventListener('click', target)
      screen.removeEventListener('pointerdown', target)
      screen.removeEventListener('pointerup', release)
      screen.removeEventListener('pointercancel', release)
      screen.removeEventListener('lostpointercapture', release)
      if (active !== undefined && screen.hasPointerCapture(active))
        screen.releasePointerCapture(active)
      cancelAnimationFrame(raf)
      if (landscape) {
        landscapeRef.current = null
        landscape.stop()
        steer.current = null
      }
    }
  }, [moving, entry, frame, image, scene, seaside, night, progress])
  useLayoutEffect(() => {
    landscapeRef.current?.update(count, arrivals)
  }, [scene, moving, count, arrivals])

  return (
    <div
      ref={frame}
      className="screening-art"
      data-scene={scene.id}
      data-motion={moving}
      data-blending={blending || undefined}
      data-viewers={count + 1}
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
        {night && moving && <span className="night-meteor" />}
        {!seaside && (moving || !entry) && (
          <canvas
            key={'weather-' + scene.id}
            className={moving ? 'scene-weather' : 'scene-company'}
            ref={canvas}
            width={night ? 1200 : 1024}
            height={night ? 800 : 512}
          />
        )}
      </div>
      {seaside && (
        <>
          <div className="distant-gulls">
            {[2, 3, 4, 5, 6].map(seat => (
              <GullSeat key={seat} seat={seat} moving={moving} wake={wake} />
            ))}
          </div>
          <div className="sky-lead" ref={lead}>
            <div className="sky-flock">
              <div className="sky-sprite">
                <Gull />
              </div>
              <GullSeat seat={1} moving={moving} wake={wake} />
            </div>
          </div>
          <div ref={pulses} />
        </>
      )}
      {overlay && (
        <img
          key={scene.id}
          ref={previous}
          className="scene-previous"
          data-scene={overlay.id}
          src={overlay.image}
          alt=""
          draggable={false}
        />
      )}
      {moving && automatic && (
        <div className="sky-alignment" ref={glow}>
          <span className="eclipse-edge" />
          <span className="eclipse-glimmer" />
        </div>
      )}
    </div>
  )
}
