import { activeShareFor } from '@local-party/shared'
import { useLayoutEffect, useRef, useState } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { ChatPanel } from '@/features/chat/ChatPanel'
import { SessionInfo } from './DiagnosticNotice'
import { playableCount } from './memberPlayback'
import { usePlaybackAttention } from './usePlaybackAttention'
import { AttentionButton } from './AttentionButton'
import { UserList } from './UserList'
import { NameEditor } from './NameEditor'
import { ClearChatButton } from './ClearChatDialog'

export type PanelTab = 'chat' | 'users'

export function RoomPanel({
  queued = 0,
  tab,
  onTabChange,
  open,
}: {
  queued?: number
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  open: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const expandButton = useRef<HTMLButtonElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const user = useAppStore(s => s.currentUser)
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
  return (
    <aside
      aria-label="房间面板"
      className="cinema-room-panel"
      data-open={open}
      data-tab={tab}
      data-expanded={expanded}
      onTouchStart={event => {
        swipe.current = null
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
      onTouchEnd={event => {
        const start = swipe.current
        swipe.current = null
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
          setExpanded(dy < 0)
      }}
      onTouchCancel={() => {
        swipe.current = null
      }}
    >
      <span role="status" className="sr-only">
        {attention.label}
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
            ready !== null && (
              <span className="text-ready text-xs">
                {ready} / {count} 可播放
              </span>
            )
          )}
        </div>
        <h2 className="text-sm font-semibold">聊天</h2>
        <button
          ref={expandButton}
          className="panel-expand"
          aria-expanded={expanded}
          aria-label={expanded ? '还原播放区' : '放大聊天区'}
          title={expanded ? '下拉还原播放区' : '上拉放大聊天区'}
          onClick={() => setExpanded(!expanded)}
        >
          <ControlIcon name="chevron" />
        </button>
        <ClearChatButton />
      </div>
      <div className="panel-users" ref={members}>
        <UserList
          queued={queued}
          attention={attention}
          onLocate={focusMember}
          ready={ready}
          editName={() => setEditing(true)}
        />
        <SessionInfo />
      </div>
      <ChatPanel />
      {user && editing && (
        <NameEditor nickname={user.username} close={() => setEditing(false)} />
      )}
    </aside>
  )
}
