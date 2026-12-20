import type { User } from '@local-party/shared'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { motionAllowed } from '@/components/ui/motion'
import { useScene } from './screeningScenes'

const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
function observeMotion(change: () => void) {
  document.addEventListener('visibilitychange', change)
  reduced?.addEventListener('change', change)
  return () => {
    document.removeEventListener('visibilitychange', change)
    reduced?.removeEventListener('change', change)
  }
}

export function useSceneMotion() {
  const enabled = useSyncExternalStore(observeMotion, motionAllowed)
  const paused = useScene(state => state.paused)
  return enabled && !paused
}

export const ArrivalContext = createContext<readonly User[]>([])

export interface SceneBounds {
  frame: DOMRect
  image: DOMRect
  lead: DOMRect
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
    fade.onfinish = fade.oncancel = () => still.remove()
  })
}

// Carry geometry only through the route change. The new controls are
// interactive immediately. The still stays proportional as its edges open.
export function useSceneHandoff(entry: boolean, id: string, motion: boolean) {
  const savedRef = useContext(EntryBounds)
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const lead = useRef<HTMLDivElement>(null)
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
    if (!node || !plane || !sprite || !savedRef) return
    if (entry) {
      return () => {
        if (!motion || !node.isConnected) return
        const saved = {
          frame: node.getBoundingClientRect(),
          image: plane.getBoundingClientRect(),
          lead: sprite.getBoundingClientRect(),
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
    const box = node.getBoundingClientRect()
    const still = plane.getBoundingClientRect()
    const mark = sprite.getBoundingClientRect()
    if (
      !box.width ||
      !still.width ||
      !old.frame.width ||
      Math.abs(old.frame.top - box.top) > 40 ||
      Math.abs(old.frame.left - box.left) > 40
    )
      return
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
    const glide = sprite.animate(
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
    const stop = () => {
      crop.cancel()
      fit.cancel()
      glide.cancel()
      actions?.cancel()
      panel?.cancel()
      window.removeEventListener('resize', stop)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('keydown', stop, true)
    }
    window.addEventListener('resize', stop)
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('keydown', stop, true)
    crop.onfinish = stop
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
  }, [entry, id, motion, savedRef])
  return { frame, image, lead }
}
