import { activeShareFor, canPlay } from '@local-party/shared'
import { useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { ChatPanel } from '@/features/chat/ChatPanel'
import { SessionInfo } from './DiagnosticNotice'
import { UserList } from './UserList'
import { NameEditor } from './NameEditor'
import { ClearChatButton } from './ClearChatDialog'

export type PanelTab = 'chat' | 'users'

export function RoomPanel({
  tab,
  onTabChange,
  open,
}: {
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  open: boolean
}) {
  const [editing, setEditing] = useState(false)
  const user = useAppStore(s => s.currentUser)
  const count = useAppStore(s => s.users.length)
  const ready = useAppStore(
    s => s.media.source && s.users.filter(u => canPlay(u, s.media)).length,
  )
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
    >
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
          {ready !== null && (
            <span className="text-ready text-xs">
              {ready} / {count} 可播放
            </span>
          )}
        </div>
        <h2 className="text-sm font-semibold">聊天</h2>
        <ClearChatButton />
      </div>
      <div className="panel-users">
        <UserList ready={ready} editName={() => setEditing(true)} />
        <SessionInfo />
      </div>
      <ChatPanel />
      {user && editing && (
        <NameEditor nickname={user.username} close={() => setEditing(false)} />
      )}
    </aside>
  )
}
