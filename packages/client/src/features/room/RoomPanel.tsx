import { useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { ChatPanel } from '@/features/chat/ChatPanel'
import { MobileTabs } from '@/features/room/MobileTabs'
import { ClearChatDialog } from '@/features/room/ClearChatDialog'
import { SidebarHeader } from './SidebarHeader'
import { UserList } from './UserList'
import { NameEditor } from './NameEditor'
import { VideoActions } from '@/features/player/VideoActions'

const desktopQuery = '(min-width: 768px)'
function subscribeDesktop(change: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}
const isDesktop = () => window.matchMedia(desktopQuery).matches

interface Props {
  open: boolean
  file: File | null
  hasVideo: boolean
  canShare: boolean
  received: boolean
  subtitleName: string | null
  onRemoveSubtitle: () => void
  onSubtitle: (file: File) => void
  onPick: () => void
  onShare: () => void
  onSave: (file: File) => void
  onLeave: () => void
}

export function RoomPanel({
  open,
  file,
  hasVideo,
  canShare,
  received,
  subtitleName,
  onSubtitle,
  onRemoveSubtitle,
  onPick,
  onShare,
  onSave,
  onLeave,
}: Props) {
  const [tab, setTab] = useState<'chat' | 'users' | 'info'>('chat')
  const [clear, setClear] = useState(false)
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop)
  const roomId = useAppStore(s => s.roomId)
  const roomName = useAppStore(s => s.roomName)
  const user = useAppStore(s => s.currentUser)
  const host = useAppStore(s => s.hostId)
  const isHost = !!user && user.id === host
  const hasMessages = useAppStore(s => s.messages.length > 0)
  const socket = useAppStore(s => s.socket)
  const showInfo = tab === 'info'
  return (
    <aside
      aria-label="房间面板"
      inert={desktop && !open}
      className={`md:ease-smooth relative z-20 flex min-h-0 flex-1 flex-col bg-white shadow-lg md:absolute md:inset-y-0 md:right-0 md:w-80 md:transition-transform md:duration-200 ${open ? 'md:translate-x-0' : 'md:translate-x-full'}`}
    >
      {clear && isHost && (
        <ClearChatDialog
          onClose={() => setClear(false)}
          onConfirm={() => {
            if (socket?.connected) socket.emit('clear_chat_history')
            setClear(false)
          }}
        />
      )}
      <SidebarHeader
        roomId={roomId ?? ''}
        roomName={roomName}
        isHost={isHost}
        hasMessages={hasMessages}
        showDetails={showInfo}
        onClearChat={() => setClear(true)}
        onLeave={onLeave}
      />
      <div className="md:hidden">
        <MobileTabs activeTab={tab} onTabChange={setTab} />
      </div>
      <div
        className={`pb-safe flex min-h-0 flex-1 flex-col ${tab === 'chat' ? 'overflow-hidden' : 'overflow-y-auto'} md:overflow-y-auto`}
      >
        {user && (
          <div
            className={`${showInfo ? 'block' : 'hidden'} shrink-0 px-4 pt-3 md:block`}
          >
            <NameEditor nickname={user.username} />
          </div>
        )}
        <div
          className={`${tab === 'users' ? 'block' : 'hidden'} md:block md:max-h-[33%] md:overflow-y-auto`}
        >
          <UserList />
        </div>
        <ChatPanel
          className={`${tab === 'chat' ? 'flex' : 'hidden'} flex-1 md:flex md:min-h-32`}
          canShare={canShare}
          onShare={onShare}
        />
        <div className={`${showInfo ? 'block' : 'hidden'} md:block`}>
          <VideoActions
            isHost={isHost}
            hasVideo={hasVideo}
            canShare={canShare}
            isP2PVideo={received}
            subtitleName={subtitleName}
            onUploadSubtitle={onSubtitle}
            onRemoveSubtitle={onRemoveSubtitle}
            showSaveFilePicker={onSave}
            pickFile={onPick}
            fileObject={file}
            onShare={onShare}
          />
        </div>
      </div>
    </aside>
  )
}
