import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import { playFeedback } from '@/components/ui/motion'
import { useAppStore } from '@/stores/useAppStore'
import { exitPageFullscreen } from '@/features/player/usePlayerFullscreen'
import { pendingOffer } from '@/features/transfer/transferInbox'
import type { PanelTab } from './RoomPanel'

export function useRoomLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [tab, setTab] = useState<PanelTab>('chat')
  const layoutRef = useRef<HTMLElement>(null)
  const [focusShare, setFocusShare] = useState<{ id: string } | null>(null)
  const openChat = useCallback(() => {
    setSidebarOpen(true)
    setTab('chat')
  }, [])
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        const incoming = pendingOffer(state)
        if (incoming && incoming !== pendingOffer(previous)) openChat()
      }),
    [openChat],
  )
  const showMessage = useCallback(
    async (id: string) => {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen()
        } catch {
          return void toast.error('请先退出全屏查看分享')
        }
      }
      exitPageFullscreen()
      openChat()
      setFocusShare({ id })
    },
    [openChat],
  )
  useLayoutEffect(() => {
    if (!focusShare) return
    const card = document.getElementById('share-' + focusShare.id)
    const log = card?.closest('[role="log"]')
    if (card && log)
      log.scrollTop +=
        card.getBoundingClientRect().top - log.getBoundingClientRect().top - 8
    card?.focus({ preventScroll: true })
    if (!card || document.activeElement !== card) return
    const stop = playFeedback(
      card,
      [
        { boxShadow: '0 0 0 2px transparent' },
        {
          boxShadow:
            '0 0 0 5px color-mix(in srgb, var(--accent) 43%, transparent)',
          offset: 0.25,
        },
        { boxShadow: '0 0 0 8px transparent' },
      ],
      { id: 'share-locate', duration: 800, easing: 'ease-out' },
    )
    if (!stop) return
    card.addEventListener('blur', stop, { once: true })
    return () => {
      card.removeEventListener('blur', stop)
      stop()
    }
  }, [focusShare])
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), [])
  // Android resizes the layout viewport, while iOS may only resize its visual viewport.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const resize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const root = layoutRef.current
        if (!root) return
        if (
          Math.abs(viewport.scale - 1) < 0.01 &&
          window.innerHeight - viewport.height > 4
        )
          root.style.setProperty(
            '--usable-viewport-height',
            Math.round(viewport.height) + 'px',
          )
        else root.style.removeProperty('--usable-viewport-height')
      })
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', resize)
    }
  }, [])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !document.querySelector(
          'dialog[open],:popover-open,[data-source-picker],[data-page-fullscreen="true"]',
        ) &&
        !document.fullscreenElement
      )
        setSidebarOpen(true)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])

  return {
    layoutRef,
    sidebarOpen,
    toggleSidebar,
    tab,
    setTab,
    openChat,
    showMessage,
  }
}
