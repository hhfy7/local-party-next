import { isActiveShare } from '@local-party/shared'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import {
  Brand,
  Button,
  ThemeControl,
  StatusBadge,
} from '@/components/ui/CinemaUI'
import { RoomInviteButton } from './RoomInviteButton'
import { ClearChatDialog } from './ClearChatDialog'

export function RoomHeader({ onLeave }: { onLeave: () => void }) {
  const roomId = useAppStore(s => s.roomId)
  const roomName = useAppStore(s => s.roomName)
  const count = useAppStore(s => s.users.length)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const host = useAppStore(
    s => !!s.currentUser && s.hostId === s.currentUser.id,
  )
  const hasMessages = useAppStore(s =>
    s.messages.some(item => !isActiveShare(item)),
  )
  const socket = useAppStore(s => s.socket)
  const [clear, setClear] = useState(false)
  return (
    <header className="room-header" data-solo={count === 1}>
      <div className="room-header-identity">
        <div className="room-brand">
          <Brand />
        </div>
        <div className="room-name">
          <h2 className="truncate font-bold">{roomName}</h2>
          <p className="text-muted text-xs">
            房间号{' '}
            <span className="text-accent font-mono font-semibold">
              {roomId}
            </span>
            <span className="mobile-count">
              {' '}
              · {connected ? count + ' 人' : '正在重连'}
            </span>
          </p>
        </div>
      </div>
      <div className="room-header-actions">
        <span className="room-online">
          <StatusBadge tone={connected ? 'ready' : 'attention'}>
            {connected ? `${count} 人在线` : '正在恢复连接'}
          </StatusBadge>
        </span>
        <ThemeControl />
        {host && (
          <button
            aria-label="清空聊天记录"
            title="清空聊天记录"
            disabled={!hasMessages}
            onClick={() => setClear(true)}
            className="header-icon clear-chat"
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 10v6m4-6v6"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <RoomInviteButton roomId={roomId ?? ''} />
        <Button
          variant="quiet"
          className="leave-button"
          aria-label="离开房间"
          title="离开房间"
          onClick={onLeave}
        >
          <ControlIcon name="leave" />
        </Button>
      </div>
      {clear && host && (
        <ClearChatDialog
          onClose={() => setClear(false)}
          onConfirm={() => {
            if (socket?.connected) socket.emit('clear_chat_history')
            setClear(false)
          }}
        />
      )}
    </header>
  )
}
