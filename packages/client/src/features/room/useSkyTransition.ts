import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { observeEclipse } from '@/components/ui/eclipse'
import { dayScene, nightScene, twilight, type Scene } from './screeningScenes'

function ramp(from: number, to: number, position: number) {
  const x = Math.min(1, Math.max(0, (position - from) / (to - from)))
  return x * x * (3 - 2 * x)
}

// Keep foreground contrast through the middle without tweening the ink
// through its own background. The switch still commits only on release.
function palette(home: HTMLElement, position: number) {
  const t = ramp(0.1, 0.9, position)
  const dark = position >= 0.5
  const mode = dark ? 'dark' : 'light'
  if (home.dataset.skyTheme !== mode) home.dataset.skyTheme = mode
  const ink = ramp(0.025, 0.41, dark ? 1 - t : t)
  const center = [110, 118, 131]
  const bold = dark ? [255, 255, 255] : [0, 0, 0]
  function color(name: string, from: number[], to: number[], amount: number) {
    const rgb = from.map((v, i) => Math.round(v + (to[i]! - v) * amount))
    home.style.setProperty(name, 'rgb(' + rgb.join(' ') + ')')
  }
  const phase = 2 * t - Number(dark)
  color(
    '--page',
    dark ? center : [245, 249, 255],
    dark ? [16, 25, 41] : center,
    phase,
  )
  color(
    '--panel',
    dark ? center : [255, 255, 255],
    dark ? [25, 37, 59] : center,
    phase,
  )
  color('--body', dark ? [244, 247, 252] : [21, 43, 69], bold, ink)
  color('--muted', dark ? [185, 198, 220] : [82, 102, 129], bold, ink)
}

function restore(home: HTMLElement | null) {
  if (!home?.dataset.skyTheme) return
  delete home.dataset.skyTheme
  for (const name of ['--page', '--panel', '--body', '--muted'])
    home.style.removeProperty(name)
}

export function useSkyTransition(
  enabled: boolean,
  scene: Scene,
  frame: RefObject<HTMLDivElement | null>,
) {
  const [active, setActive] = useState(false)
  const [shown, setShown] = useState(scene)
  const day = useRef<HTMLImageElement>(null)
  const night = useRef<HTMLImageElement>(null)
  const dusk = useRef<HTMLImageElement>(null)
  const state = useRef({ position: 0, active: false, flash: 0 })
  const blending = enabled && active
  if (!enabled && active) setActive(false)
  if (!enabled && shown !== scene) setShown(scene)

  const paint = useCallback(() => {
    const art = frame.current
    const { position: p, active } = state.current
    if (!art || !active) return
    // The bottom layer stays opaque. On a cold connection hold the old
    // exposure until the next one decodes. A missing dusk never blocks night.
    const hasDay = day.current?.naturalWidth
    const hasNight = night.current?.naturalWidth
    const hasDusk = dusk.current?.naturalWidth
    const progress = !hasDay ? 1 : !hasNight ? 0 : p
    art.style.setProperty(
      '--dusk',
      String(hasDay && hasNight && hasDusk ? ramp(0.015, 0.5, p) : 0),
    )
    art.style.setProperty(
      '--night',
      String(ramp(hasDusk ? 0.43 : 0, 1, progress)),
    )
    art.style.setProperty('--daylight', String(1 - ramp(0.31, 0.74, progress)))
    art.style.setProperty('--lamp', String(ramp(0.27, 0.79, progress)))
  }, [frame])

  useLayoutEffect(() => {
    if (!enabled) return
    const art = frame.current!
    const home = art.closest<HTMLElement>('.cinema-home')
    let warm: HTMLImageElement[] | undefined
    function prepare() {
      if (warm) return
      const other = art.dataset.scene === 'night' ? dayScene : nightScene
      warm = [other.image, twilight].map(src => {
        const img = new Image()
        img.src = src
        return img
      })
    }
    const current = state.current
    function reset() {
      for (const name of [
        '--dusk',
        '--night',
        '--daylight',
        '--lamp',
        '--flash',
      ])
        art.style.removeProperty(name)
      restore(home)
    }
    const unsubscribe = observeEclipse((position, flash, active) => {
      const change = active !== current.active
      const moved = current.position !== position
      if (!change && !moved && flash === current.flash) return
      current.flash = flash
      current.position = position
      if (change) {
        current.active = active
        setActive(active)
        if (!active) reset()
      }
      // The short flare outlives the slide. Let it finish on the beacon.
      art.style.setProperty('--flash', String(flash))
      if (!active || (!moved && !change)) return
      if (home) palette(home, position)
      paint()
    }, prepare)
    return () => {
      unsubscribe()
      current.active = false
      reset()
    }
  }, [enabled, frame, paint])

  useLayoutEffect(() => {
    // The incoming image may have finished loading during a drag. Keeping
    // the same element on release means there is no second load event.
    const selected = scene === dayScene ? day.current : night.current
    if (selected?.naturalWidth) setShown(scene)
    paint()
  }, [blending, scene, paint])

  function loaded(id: Scene) {
    if (id === scene) setShown(id)
    paint()
  }
  return {
    day,
    night,
    dusk,
    blending,
    loaded,
    paint,
    shown,
    showBoth: blending || shown !== scene,
  }
}
