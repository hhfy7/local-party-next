import {
  createContext,
  useContext,
  useLayoutEffect,
  type RefObject,
} from 'react'

export const OverlayState = createContext<{
  release: (() => void) | null
  reopening: boolean
}>({ release: null, reopening: false })

// Closing the native dialog immediately restores focus. A second tap at
// the same spot can then hit the film or bring up the keyboard underneath.
export function presentDialog(dialog: HTMLDialogElement) {
  let lastPress: { x: number; y: number; until: number } | undefined
  const remember = (event: MouseEvent) => {
    lastPress =
      event.detail > 0 && event.button === 0
        ? { x: event.clientX, y: event.clientY, until: performance.now() + 300 }
        : undefined
  }
  dialog.showModal()
  dialog.addEventListener('click', remember, true)
  return () => {
    dialog.removeEventListener('click', remember, true)
    dialog.close()
    if (!lastPress) return
    const { x, y, until } = lastPress
    const remaining = until - performance.now()
    if (remaining <= 0) return
    const guard = new AbortController()
    const stopRepeat = (event: MouseEvent) => {
      if (
        event.button !== 0 ||
        (event.type === 'click' && event.detail === 0) ||
        Math.hypot(event.clientX - x, event.clientY - y) > 16 ||
        // Selecting another file can open a fresh panel at the same point.
        (event.target instanceof Element &&
          event.target.closest('dialog[open]'))
      )
        return guard.abort()
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const options = { capture: true, signal: guard.signal }
    window.addEventListener('pointerdown', stopRepeat, options)
    window.addEventListener('mousedown', stopRepeat, options)
    window.addEventListener('click', stopRepeat, options)
    window.setTimeout(() => guard.abort(), remaining)
  }
}

export function useOverlayExit(ref: RefObject<HTMLElement | null>) {
  const { release: exit, reopening } = useContext(OverlayState)
  useLayoutEffect(() => {
    if (!exit) return
    const fade = ref.current
      ?.getAnimations?.()
      .find(
        animation =>
          'transitionProperty' in animation &&
          animation.transitionProperty === 'opacity',
      )
    if (!fade) return exit()
    let live = true
    const finish = () => {
      if (live) exit()
    }
    void fade.finished.then(finish, finish)
    return () => {
      live = false
    }
  }, [exit, ref])
  return { closing: !!exit, reopening }
}
