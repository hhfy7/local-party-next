import {
  activeShareFor,
  isActiveShare,
  ROOM_CAPACITY,
  type User,
} from '@local-party/shared'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { playFeedback } from '@/components/ui/motion'
import { useAppStore } from '@/stores/useAppStore'
import { ChatPanel } from '@/features/chat/ChatPanel'
import { SessionInfo } from './DiagnosticNotice'
import { playableCount } from './memberPlayback'
import { usePlaybackAttention } from './usePlaybackAttention'
import { AttentionButton } from './AttentionButton'
import { UserList } from './UserList'
import { ClearChatButton } from './ClearChatDialog'
import './members.css'

export type PanelTab = 'chat' | 'users'

// The sidebar stays mounted while closing. Keep it out of the focus order
// during the transition, but restore access if the layout stacks instead.
const sidebar = window.matchMedia?.(
  '(min-width: 1200px), (min-width: 600px) and (orientation: landscape)',
)
function observeLayout(update: () => void) {
  sidebar?.addEventListener('change', update)
  return () => sidebar?.removeEventListener('change', update)
}

export interface ShareTarget {
  id: string
  focus: boolean
}

function usePanelExpansion(shareTarget: ShareTarget | null = null) {
  const [manual, setManual] = useState(false)
  const [fitted, setFitted] = useState<ShareTarget | null>(null)
  const dismissed = useRef<ShareTarget | null>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const trackShare = useAppStore(s => {
    if (!shareTarget) return false
    const card = s.messages.find(m => m.id === shareTarget.id)
    return (
      card?.type === 'share' &&
      card.revision === s.media.revision &&
      (shareTarget.focus ||
        isActiveShare(card) ||
        card.state.status === 'failed')
    )
  })
  const expanded = manual || (trackShare && fitted === shareTarget)
  function setExpanded(next: boolean) {
    dismissed.current = shareTarget
    setFitted(null)
    setManual(next)
  }
  useLayoutEffect(() => {
    if (!shareTarget) return
    const card = document.getElementById('share-' + shareTarget.id)
    const log = card?.closest('[role="log"]')
    if (!shareTarget.focus && !expandButton.current?.offsetWidth) return
    if (card && log)
      log.scrollTop +=
        card.getBoundingClientRect().top - log.getBoundingClientRect().top - 8
    if (!shareTarget.focus) return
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
  }, [shareTarget])
  // Watch just this card. A failure can add a reason and a retry action
  // after the original invitation already fit.
  useLayoutEffect(() => {
    if (
      !shareTarget ||
      !trackShare ||
      expanded ||
      dismissed.current === shareTarget
    )
      return
    const card = document.getElementById('share-' + shareTarget.id)
    const log = card?.closest('[role="log"]')
    if (!card || !log) return
    const fit = () => {
      if (!expandButton.current?.offsetWidth || !log.clientHeight) return
      const bounds = card.getBoundingClientRect()
      const area = log.getBoundingClientRect()
      // Don't take over if the reader has already scrolled away.
      if (
        bounds.bottom > area.top &&
        bounds.top < area.bottom &&
        bounds.height + 16 > log.clientHeight
      )
        setFitted(shareTarget)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(card)
    observer.observe(log)
    return () => observer.disconnect()
  }, [shareTarget, trackShare, expanded])
  return { expanded, setExpanded, expandButton }
}

export function RoomPanel({
  emptyHint,
  shareTarget,
  queued = 0,
  arrivals = [],
  tab,
  onTabChange,
  open,
}: {
  emptyHint?: string | undefined
  shareTarget?: ShareTarget | null
  queued?: number
  arrivals?: readonly User[]
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  open: boolean
}) {
  const sideBySide = useSyncExternalStore(
    observeLayout,
    () => !!sidebar?.matches,
  )
  const { expanded, setExpanded, expandButton } = usePanelExpansion(shareTarget)
  const panel = useRef<HTMLElement>(null)
  const startTop = useRef<number | null>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const count = useAppStore(s => s.users.length)
  const ready = useAppStore(playableCount)
  const attention = usePlaybackAttention()
  const showNotice = tab === 'chat' && !!attention.label
  const members = useRef<HTMLDivElement>(null)
  const locate = useRef(false)
  function focusMember() {
    const panel = members.current
    const row = panel?.querySelector<HTMLElement>('[data-attention="true"]')
    if (!panel || !row) return
    row.focus({ preventScroll: true })
    const bounds = panel.getBoundingClientRect()
    const card = row.getBoundingClientRect()
    if (card.top < bounds.top || card.bottom > bounds.bottom)
      panel.scrollTop += card.top - bounds.top
  }
  useLayoutEffect(() => {
    if (tab === 'users' && locate.current) focusMember()
    locate.current = false
  }, [tab])
  function endPull() {
    swipe.current = null
    panel.current?.style.removeProperty('--panel-pull')
    panel.current?.removeAttribute('data-pulling')
  }
  function expand(next: boolean) {
    if (expanded === next) return
    startTop.current = panel.current?.getBoundingClientRect().top ?? null
    setExpanded(next)
  }
  // Only deliberate expansion moves the panel. Rotation and keyboard resizes
  // adopt the new layout immediately, without animating the video or list.
  useLayoutEffect(() => {
    const from = startTop.current
    startTop.current = null
    const node = panel.current
    if (
      from === null ||
      !node ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return
    const distance = from - node.getBoundingClientRect().top
    if (!distance) return
    const settling = node.animate?.(
      [{ translate: '0 ' + distance + 'px' }, { translate: '0 0' }],
      { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' },
    )
    if (!settling) return
    const cancel = () => {
      settling.cancel()
      window.removeEventListener('resize', cancel)
      window.visualViewport?.removeEventListener('resize', cancel)
    }
    window.addEventListener('resize', cancel)
    window.visualViewport?.addEventListener('resize', cancel)
    settling.onfinish = cancel
    return cancel
  }, [expanded])
  const latest = useAppStore(s =>
    s.messages.reduce<string | undefined>(
      (last, m) =>
        m.type === 'text' || m.type === 'recommendation' ? m.id : last,
      undefined,
    ),
  )
  const transfer = useAppStore(s =>
    activeShareFor(
      s.messages,
      s.currentUser?.id === s.hostId ? undefined : s.currentUser?.clientId,
    ),
  )
  const [lastRead, setLastRead] = useState(latest)
  const notice =
    tab !== 'chat' &&
    (transfer ? '影片分享' : latest && latest !== lastRead ? '新消息' : '')
  function switchTab(next: PanelTab) {
    setLastRead(latest)
    onTabChange(next)
  }
  const arrival =
    arrivals.length > 1 ? arrivals.length + ' 位朋友' : arrivals[0]?.username
  const meter = ready === null ? count : ready + '/' + count
  const lastMeter = useRef(meter)
  useLayoutEffect(() => {
    if (meter === lastMeter.current) return
    lastMeter.current = meter
    const indicators = panel.current?.querySelectorAll(
      '.member-count, .panel-summary .text-ready',
    )
    const stop = Array.from(indicators ?? [], indicator =>
      playFeedback(
        indicator,
        [
          { opacity: 0.35, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        {
          id: 'room-count',
          duration: 270,
          easing: 'cubic-bezier(.2,.8,.25,1)',
        },
      ),
    )
    return () => stop.forEach(cancel => cancel?.())
  }, [meter])
  return (
    <aside
      ref={panel}
      inert={sideBySide && !open}
      aria-label="房间面板"
      className="cinema-room-panel"
      data-open={open}
      data-tab={tab}
      data-expanded={expanded}
      onFocusCapture={event => {
        if (tab !== 'chat' && event.target.closest('.chat-panel'))
          switchTab('chat')
      }}
      onTouchStart={event => {
        endPull()
        const point = event.touches[0]
        if (
          !point ||
          event.touches.length !== 1 ||
          !expandButton.current?.offsetWidth
        )
          return
        const target = event.target
        if (!(target instanceof Element)) return
        // The header always works. Inside the log only take an upward pull
        // from the latest message, leaving normal history scrolling alone.
        if (!target.closest('.panel-head')) {
          const log = target.closest('[role="log"]')
          if (
            expanded ||
            !log ||
            log.scrollHeight - log.clientHeight - log.scrollTop > 2 ||
            target.closest('button, summary, a, input, [data-source-picker]')
          )
            return
        }
        swipe.current = { x: point.clientX, y: point.clientY }
      }}
      onTouchMove={event => {
        const start = swipe.current
        const point = event.touches[0]
        if (!start || !point || event.touches.length !== 1) return
        const dy = point.clientY - start.y
        if (Math.abs(dy) <= Math.abs(point.clientX - start.x)) return
        const pull = expanded ? Math.max(0, dy) : Math.min(0, dy)
        event.currentTarget.setAttribute('data-pulling', '')
        event.currentTarget.style.setProperty(
          '--panel-pull',
          Math.max(-10, Math.min(10, pull / 4)) + 'px',
        )
      }}
      onTouchEnd={event => {
        const start = swipe.current
        endPull()
        const point = event.changedTouches[0]
        if (
          !start ||
          !point ||
          event.touches.length ||
          !expandButton.current?.offsetWidth
        )
          return
        const dy = point.clientY - start.y
        if (
          Math.abs(dy) >= 36 &&
          Math.abs(dy) > Math.abs(point.clientX - start.x)
        )
          expand(dy < 0)
      }}
      onTouchCancel={endPull}
    >
      <span role="status" className="sr-only">
        {attention.label || (arrival && arrival + '来了')}
      </span>
      <div className="panel-head">
        <div className="tab-strip panel-tabs">
          <button
            aria-pressed={tab === 'chat'}
            onClick={() => switchTab('chat')}
          >
            聊天{notice && <small> · {notice}</small>}
          </button>
          <button
            aria-pressed={tab === 'users'}
            onClick={() => switchTab('users')}
          >
            成员 · {count}
          </button>
          {showNotice ? (
            <AttentionButton
              label={attention.label}
              onOpen={() => {
                locate.current = true
                switchTab('users')
              }}
            />
          ) : (
            <div className="panel-summary">
              {tab === 'chat' && (!sideBySide || open) && (
                <Welcome batch={arrivals[0]?.clientId} label={arrival} />
              )}
              {ready !== null ? (
                <span className="text-ready">
                  {ready} / {count} 可播放
                </span>
              ) : (
                tab === 'users' && (
                  <span className="text-muted">
                    {count} / {ROOM_CAPACITY}
                  </span>
                )
              )}
            </div>
          )}
        </div>
        <h2 className="text-sm font-semibold">聊天</h2>
        <button
          ref={expandButton}
          className="panel-expand"
          aria-expanded={expanded}
          aria-label={expanded ? '还原播放区' : '放大聊天区'}
          title={expanded ? '下拉还原播放区' : '上拉放大聊天区'}
          onClick={() => expand(!expanded)}
        >
          <span>
            <ControlIcon name="chevron" />
            {expanded ? '还原' : '放大'}
          </span>
        </button>
        <ClearChatButton />
      </div>
      <div className="panel-users" ref={members}>
        <UserList
          queued={queued}
          arrivals={arrivals}
          attention={attention}
          onLocate={focusMember}
          onInteract={() => switchTab('users')}
          ready={ready}
        />
        {/* A hidden pane must not reopen a previous cleanup confirmation. */}
        <SessionInfo key={sideBySide && !open ? 'closed' : tab} />
      </div>
      <ChatPanel emptyHint={emptyHint} />
    </aside>
  )
}

// Stay mounted while the chat can show a greeting. Its opening snapshot
// belongs to the previous tab, closed sidebar or higher-priority notice.
function Welcome({
  batch,
  label,
}: {
  batch: string | undefined
  label: string | undefined
}) {
  const [initial] = useState(batch)
  const welcome = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  useLayoutEffect(() => {
    const node = welcome.current
    if (!node || !batch || batch === initial) {
      from.current = 0
      return
    }
    // Ease only the entrance and exit. The long hold shouldn't delay the name.
    const easing = 'cubic-bezier(.2,.8,.25,1)'
    const stop = playFeedback(
      node,
      [
        {
          opacity: from.current,
          transform: from.current ? 'none' : 'translateY(5px)',
          easing,
        },
        { opacity: 1, transform: 'none', offset: 0.14 },
        { opacity: 1, transform: 'none', offset: 0.78, easing },
        { opacity: 0, transform: 'translateY(-4px)' },
      ],
      { id: 'welcome-friend', duration: 2050, fill: 'forwards' },
    )
    if (!stop) return
    return () => {
      // A new group may arrive before the preceding greeting has left.
      from.current = node.isConnected
        ? Number(getComputedStyle(node).opacity)
        : 0
      stop()
    }
  }, [batch, initial])
  if (!label || batch === initial) return null
  return (
    <span ref={welcome} className="panel-arrival" aria-hidden="true">
      <span>{label}</span>来了
    </span>
  )
}
