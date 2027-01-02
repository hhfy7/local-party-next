import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'
import { Brand, Button, StatusBadge } from '@/components/ui/CinemaUI'
import { RoomAppearance } from './RoomAppearance'
import { RoomInviteButton } from './RoomInviteButton'

export function RoomHeader({
  onInviteCopied,
  onLeave,
  sidebarOpen,
  onToggle,
}: {
  onInviteCopied: () => void
  onLeave: () => void
  sidebarOpen: boolean
  onToggle: () => void
}) {
  const roomId = useAppStore(s => s.roomId)
  const roomName = useAppStore(s => s.roomName)
  const count = useAppStore(
    s => s.users.filter(user => !user.awaitingReceipt).length,
  )
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  return (
    <header className="room-header">
      <div className="room-header-identity">
        <div className="room-brand">
          <Brand />
        </div>
        <div className="room-name">
          <h1 title={roomName} className="max-w-full truncate font-bold">
            {roomName}
          </h1>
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
          <StatusBadge tone={connected ? 'neutral' : 'attention'}>
            {connected ? `${count} 人在线` : '正在恢复连接'}
          </StatusBadge>
        </span>
        <RoomInviteButton roomId={roomId ?? ''} onCopied={onInviteCopied} />
        <RoomAppearance />
        <button
          type="button"
          className="header-icon sidebar-toggle"
          aria-label={sidebarOpen ? '收起房间侧栏' : '展开房间侧栏'}
          title={sidebarOpen ? '沉浸模式' : '退出沉浸模式'}
          aria-expanded={sidebarOpen}
          onClick={onToggle}
        >
          <ControlIcon name="sidebar" />
        </button>
        <Button
          variant="quiet"
          className="leave-button"
          aria-label="离开房间"
          title="离开房间"
          aria-haspopup="dialog"
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            onLeave()
          }}
        >
          <ControlIcon name="leave" />
        </Button>
      </div>
    </header>
  )
}
