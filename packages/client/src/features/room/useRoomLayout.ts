import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { exitPageFullscreen } from '@/features/player/usePlayerFullscreen'
import { pendingOffer } from '@/features/transfer/transferInbox'
import type { PanelTab, ShareTarget } from './RoomPanel'

export function useRoomLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [tab, setTab] = useState<PanelTab>('chat')
  const layoutRef = useRef<HTMLElement>(null)
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null)
  const openChat = useCallback(() => {
    setSidebarOpen(true)
    setTab('chat')
  }, [])
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        const incoming = pendingOffer(state)
        if (incoming && incoming !== pendingOffer(previous)) {
          openChat()
          const card = state.messages.find(
            m => m.type === 'share' && m.transferId === incoming.id,
          )
          if (card) setShareTarget({ id: card.id, focus: false })
        } else if (
          state.currentUser?.id === state.hostId &&
          state.requestId === previous.requestId &&
          state.messages !== previous.messages
        ) {
          // A new outgoing card, including a retry. Don't reopen on progress or history replay.
          const card = state.messages[state.messages.length - 1]
          if (
            card?.type === 'share' &&
            card.state.status === 'offered' &&
            card.revision === state.media.revision &&
            !previous.messages.some(m => m.id === card.id)
          )
            setShareTarget({ id: card.id, focus: false })
        }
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
      setShareTarget({ id, focus: true })
    },
    [openChat],
  )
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
    shareTarget,
    showMessage,
  }
}
