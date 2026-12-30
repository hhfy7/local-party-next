import { useEffect, useRef, useState, type RefObject } from 'react'
import toast from 'react-hot-toast'

type AppleVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

// Browsers that implement CloseWatcher send the Android back gesture to the
// topmost open surface, even when focus has moved inside an embedded player.
type CloseWatcher = EventTarget & { destroy(): void }

// A share marker can open chat from inside a fullscreen native player.
export function exitPageFullscreen() {
  document.dispatchEvent(new Event('exitpagefullscreen'))
}

function hasTouchInput() {
  return (
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)').matches
  )
}

export function isPrimaryTouch() {
  // A laptop can have a touchscreen alongside a primary mouse or trackpad.
  return hasTouchInput() && !window.matchMedia?.('(pointer: fine)').matches
}

function requestLandscape() {
  if (!isPrimaryTouch()) return
  const orientation = window.screen.orientation
  if (!orientation?.lock || !orientation.unlock) return
  let rejected = false
  try {
    void orientation.lock('landscape').catch(() => {
      rejected = true
    })
  } catch {
    // Locking is optional even after the browser accepts fullscreen.
    return
  }
  return () => {
    if (rejected) return
    // unlock also cancels an in-flight request. Waiting for it to settle
    // could undo the lock of a newer fullscreen session.
    try {
      orientation.unlock()
    } catch {
      // An inactive document can no longer change orientation.
    }
  }
}

export function usePlayerFullscreen(
  container: RefObject<HTMLDivElement | null>,
  aspectRatio: number | undefined,
  media?: RefObject<AppleVideo | null>,
  keepControls = false,
) {
  const [mode, setMode] = useState<'inline' | 'system' | 'page'>('inline')
  const request = useRef(0)
  const portrait = aspectRatio !== undefined && aspectRatio < 1
  const landscape = aspectRatio !== undefined && aspectRatio > 1

  useEffect(() => {
    const changed = () => {
      // A browser transition supersedes pending requests, including a system exit.
      request.current++
      setMode(
        document.fullscreenElement === container.current ? 'system' : 'inline',
      )
    }
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [container])

  // Only a fullscreen room container owns the lock. An iframe or video
  // entering fullscreen on its own must not change the room’s orientation.
  useEffect(() => {
    if (
      mode !== 'system' ||
      !landscape ||
      document.fullscreenElement !== container.current
    )
      return
    return requestLandscape()
  }, [mode, landscape, container])

  useEffect(() => {
    if (mode !== 'page') return
    const close = () => setMode('inline')
    const { CloseWatcher } = window as Window & {
      CloseWatcher?: new () => CloseWatcher
    }
    const watcher = CloseWatcher && new CloseWatcher()
    watcher?.addEventListener('close', close)
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !document.querySelector(':popover-open,dialog[open]')
      )
        close()
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('exitpagefullscreen', close)
    return () => {
      watcher?.destroy()
      document.removeEventListener('keydown', escape)
      document.removeEventListener('exitpagefullscreen', close)
    }
  }, [mode])

  const toggleFullscreen = async () => {
    const panel = container.current
    if (!panel) return
    const id = ++request.current
    if (mode === 'page') return setMode('inline')
    const exiting = document.fullscreenElement === panel
    // Some mobile browsers successfully fullscreen a container but rotate it
    // to landscape. Keep a portrait touch viewport under the page's control.
    if (
      !exiting &&
      portrait &&
      window.matchMedia?.('(orientation: portrait)').matches &&
      hasTouchInput()
    )
      return setMode('page')
    const pageFallback = portrait || keepControls || hasTouchInput()
    try {
      if (exiting) await document.exitFullscreen()
      else if (panel.requestFullscreen && document.fullscreenEnabled)
        await panel.requestFullscreen()
      // Video-only fullscreen drops all page controls and can rotate a portrait film.
      else if (portrait || keepControls) setMode('page')
      else if (media?.current?.webkitEnterFullscreen)
        media.current.webkitEnterFullscreen()
      else if (pageFallback) setMode('page')
      else toast.error('当前浏览器无法进入全屏')
    } catch {
      if (container.current !== panel || id !== request.current) return
      if (!exiting && pageFallback) setMode('page')
      else toast.error('当前无法切换全屏')
    }
  }

  return {
    portrait,
    landscape,
    fullscreen: mode !== 'inline',
    pageFullscreen: mode === 'page',
    toggleFullscreen,
  }
}
