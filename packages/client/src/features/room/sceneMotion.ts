import type { User } from '@local-party/shared'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react'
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
const allowed = () => !document.hidden && !reduced?.matches

export function useSceneMotion() {
  const enabled = useSyncExternalStore(observeMotion, allowed)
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
    const stop = () => {
      crop.cancel()
      fit.cancel()
      glide.cancel()
      window.removeEventListener('resize', stop)
    }
    window.addEventListener('resize', stop)
    crop.onfinish = stop
    return stop
  }, [entry, id, motion, savedRef])
  return { frame, image, lead }
}
