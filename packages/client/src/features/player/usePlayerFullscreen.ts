import { useEffect, useState, type RefObject } from 'react'
import toast from 'react-hot-toast'

type AppleVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

// Browsers that implement CloseWatcher send the Android back gesture to the
// topmost open surface, even when focus has moved inside an embedded player.
type CloseWatcher = EventTarget & { destroy(): void }

// A share marker can open chat from inside a fullscreen native player.
export function exitPageFullscreen() {
  document.dispatchEvent(new Event('exitpagefullscreen'))
}

export function usePlayerFullscreen(
  container: RefObject<HTMLDivElement | null>,
  portrait: boolean,
  media?: RefObject<AppleVideo | null>,
) {
  const [mode, setMode] = useState<'inline' | 'system' | 'page'>('inline')

  useEffect(() => {
    const changed = () => {
      setMode(
        document.fullscreenElement === container.current ? 'system' : 'inline',
      )
    }
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [container])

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
    if (mode === 'page') return setMode('inline')
    const exiting = document.fullscreenElement === panel
    // Some mobile browsers successfully fullscreen a container but rotate it
    // to landscape. Keep a portrait touch viewport under the page's control.
    if (
      !exiting &&
      portrait &&
      window.matchMedia?.('(orientation: portrait)').matches &&
      (navigator.maxTouchPoints > 0 ||
        window.matchMedia('(pointer: coarse)').matches)
    )
      return setMode('page')
    try {
      if (exiting) await document.exitFullscreen()
      else if (panel.requestFullscreen && document.fullscreenEnabled)
        await panel.requestFullscreen()
      // Keep a portrait player inline in the page when the browser only
      // supports taking over a video element and choosing its orientation.
      else if (portrait) setMode('page')
      else if (media?.current?.webkitEnterFullscreen)
        media.current.webkitEnterFullscreen()
      else toast.error('当前浏览器无法进入全屏')
    } catch {
      if (!exiting && portrait) setMode('page')
      else toast.error('当前无法切换全屏')
    }
  }

  return {
    fullscreen: mode !== 'inline',
    pageFullscreen: mode === 'page',
    toggleFullscreen,
  }
}
