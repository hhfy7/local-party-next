import type { Audience } from './useArrivals'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { motionAllowed, observeMotion } from '@/components/ui/motion'
import type { LandscapeState } from './interactiveLandscape'
import { create } from 'zustand'

export const useScenePaused = create<boolean>(() => false)

const forcedColors = window.matchMedia?.('(forced-colors: active)')
function observeColors(change: () => void) {
  forcedColors?.addEventListener('change', change)
  return () => forcedColors?.removeEventListener('change', change)
}
export function useSceneMotion() {
  const forced = useSyncExternalStore(
    observeColors,
    () => !!forcedColors?.matches,
  )

  const enabled = useSyncExternalStore(observeMotion, motionAllowed)
  const paused = useScenePaused()
  return enabled && !paused && !forced
}

export const ArrivalContext = createContext<Audience>({
  count: 0,
  arrivals: [],
})

export interface SceneBounds {
  frame: DOMRect
  image: DOMRect
  weather: LandscapeState | null
  lead: DOMRect | undefined
  id: string
  viewportWidth: number
  viewportHeight: number
}
export const EntryBounds = createContext<RefObject<SceneBounds | null> | null>(
  null,
)

// The old room art and the native player never coexist in React. Carry only
// the decoded still across this commit, never a second copy of the moving sky.
function fadeIntoCurtain(frame: HTMLElement, plane: HTMLElement) {
  const stage = frame.closest('.stage-frame')
  const photo = plane.querySelector<HTMLImageElement>('.lobby-still')
  if (!stage || !photo?.naturalWidth || !frame.isConnected) return
  const crop = plane.getBoundingClientRect()
  const box = frame.getBoundingClientRect()
  queueMicrotask(() => {
    if (frame.isConnected || !stage.isConnected || !motionAllowed()) return
    const curtain = stage.querySelector(
      '[data-reveal="opening"][data-frame-ready="false"] .curtain-art',
    )
    if (!curtain || !photo.animate) return
    const still = document.createElement('div')
    still.className = 'departing-scene'
    Object.assign(still.style, {
      backgroundImage: `linear-gradient(transparent 40%, #061934dc), url("${photo.currentSrc}")`,
      backgroundPosition: `center, ${crop.left - box.left}px ${crop.top - box.top}px`,
      backgroundSize: `cover, ${crop.width}px ${crop.height}px`,
    })
    curtain.prepend(still)
    const fade = still.animate([{ opacity: 1 }, { opacity: 0 }], {
      id: 'lobby-to-film',
      duration: 320,
      easing: 'ease-out',
    })
    function stop() {
      fade.onfinish = fade.oncancel = null
      fade.cancel()
      unobserve()
      still.remove()
    }
    const unobserve = observeMotion(stop)
    fade.onfinish = fade.oncancel = stop
  })
}

function watchHandoff(
  node: HTMLElement,
  id: string,
  main: Animation,
  ...companions: (Animation | undefined)[]
) {
  const stop = () => {
    main.onfinish = main.oncancel = null
    main.cancel()
    for (const animation of companions) animation?.cancel()
    window.removeEventListener('resize', stop)
    window.visualViewport?.removeEventListener('resize', stop)
    window.removeEventListener('pointerdown', stop, true)
    window.removeEventListener('keydown', stop, true)
  }
  window.addEventListener('resize', stop)
  window.visualViewport?.addEventListener('resize', stop)
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('keydown', stop, true)
  main.onfinish = main.oncancel = stop
  // StrictMode reattaches effects to the same nodes. The route change
  // is consumed once, so only stop if the scene actually went away.
  return () =>
    queueMicrotask(() => {
      if (
        !node.isConnected ||
        node.dataset.scene !== id ||
        node.dataset.motion !== 'true'
      )
        stop()
    })
}

// Carry geometry and the current weather through the route change. The new controls are
// interactive immediately. The still stays proportional as its edges open.
export function useSceneHandoff(entry: boolean, id: string, motion: boolean) {
  const savedRef = useContext(EntryBounds)
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const lead = useRef<HTMLDivElement>(null)
  const progress = useRef<LandscapeState | null>(null)
  useLayoutEffect(() => {
    const node = frame.current
    const plane = image.current
    if (entry || !motion || !node || !plane) return
    return () => fadeIntoCurtain(node, plane)
  }, [entry, motion])
  useLayoutEffect(() => {
    const node = frame.current
    const plane = image.current
    const sprite = lead.current
    if (!node || !plane || !savedRef) return
    if (entry) {
      return () => {
        if (!motion || !node.isConnected) return
        const saved = {
          frame: node.getBoundingClientRect(),
          image: plane.getBoundingClientRect(),
          lead: sprite?.getBoundingClientRect(),
          weather: progress.current,
          id,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        }
        savedRef.current = saved
        // StrictMode can mount twice in the same commit. A room that opens
        // straight into a film must not replay this entrance much later.
        queueMicrotask(() => {
          if (savedRef.current === saved) savedRef.current = null
        })
      }
    }
    const old = savedRef.current
    savedRef.current = null
    if (
      !motion ||
      !old ||
      !node.animate ||
      id !== old.id ||
      old.viewportWidth !== innerWidth ||
      old.viewportHeight !== innerHeight
    )
      return
    progress.current = old.weather
    const box = node.getBoundingClientRect()
    const still = plane.getBoundingClientRect()
    const mark = sprite?.getBoundingClientRect()
    if (!box.width || !still.width || !old.frame.width) return
    if (
      Math.abs(old.frame.top - box.top) > 40 ||
      Math.abs(old.frame.left - box.left) > 40
    ) {
      // A short screen can scroll the entire old scene out of view on
      // submit. Fade only the new art, keeping all controls stationary.
      const fade = node.animate(
        { opacity: [0.35, 1] },
        {
          id: 'scene-fade',
          duration: 160,
          easing: 'ease-out',
        },
      )
      return watchHandoff(node, id, fade)
    }
    const right = Math.max(0, box.width - old.frame.width)
    const bottom = Math.max(0, box.height - old.frame.height)
    // Move the overflow edge and compensate inside it. Transforming both
    // layers avoids repainting a screen-sized animated clip on every frame.
    const dx = old.image.left - still.left + right
    const dy = old.image.top - still.top + bottom
    const size = old.image.width / still.width
    const timing = { duration: 360, easing: 'cubic-bezier(.22,.78,.2,1)' }
    const crop = node.animate(
      { transform: [`translate(${-right}px,${-bottom}px)`, 'none'] },
      { ...timing, id: 'scene-handoff' },
    )
    const fit = plane.animate(
      [
        {
          transform: `translate(${dx}px,${dy}px) scale(${size})`,
        },
        { transform: 'none' },
      ],
      timing,
    )
    const glide =
      mark &&
      old.lead &&
      sprite?.animate(
        {
          translate: [
            `${old.lead.left - mark.left + right}px ${old.lead.top - mark.top + bottom}px`,
            'none',
          ],
        },
        timing,
      )
    // Bring in the new controls independently of the image zoom.
    const room = node.closest('.room-body')
    const enter = (selector: string, delay: number, id: string) =>
      room?.querySelector(selector)?.animate(
        [
          { opacity: 0, translate: '0 9px' },
          { opacity: 1, translate: 'none' },
        ],
        { id, duration: 255, delay, fill: 'backwards', easing: timing.easing },
      )
    const actions = enter('.lobby-actions', 45, 'lobby-actions-in')
    const panel = enter('.cinema-room-panel', 85, 'room-panel-in')
    return watchHandoff(node, id, crop, fit, glide, actions, panel)
  }, [entry, id, motion, savedRef])
  return { frame, image, lead, progress }
}
