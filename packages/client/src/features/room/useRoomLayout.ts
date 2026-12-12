import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import type { PanelTab } from './RoomPanel'

export function useRoomLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [tab, setTab] = useState<PanelTab>('chat')
  const layoutRef = useRef<HTMLElement>(null)
  const [focusShare, setFocusShare] = useState<{ id: string } | null>(null)
  const socket = useAppStore(s => s.socket)
  const openChat = useCallback(() => {
    setSidebarOpen(true)
    setTab('chat')
  }, [])
  useEffect(() => {
    socket?.on('receive_transfer_offer', openChat)
    return () => {
      socket?.off('receive_transfer_offer', openChat)
    }
  }, [socket, openChat])
  const showMessage = useCallback(
    async (id: string) => {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen()
        } catch {
          return toast.error('请先退出全屏查看分享')
        }
      }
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
        !document.querySelector('dialog[open],:popover-open,.source-picker') &&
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
