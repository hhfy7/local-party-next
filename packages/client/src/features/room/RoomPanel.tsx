import { SessionInfo } from './DiagnosticNotice'
import { activeShareFor } from '@local-party/shared'
import { useContext, useState, useSyncExternalStore } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { ChatPanel } from '@/features/chat/ChatPanel'
import { ShareContext } from '@/features/transfer/shareContext'
import { MobileTabs, type PanelTab } from '@/features/room/MobileTabs'
import { UserList } from './UserList'
import { NameEditor, EditNameButton } from './NameEditor'
import { VideoActions } from '@/features/player/VideoActions'

const desktopQuery = '(min-width: 768px)'
function subscribeDesktop(change: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}
const isDesktop = () => window.matchMedia(desktopQuery).matches

interface Props {
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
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
}

export function RoomPanel({
  tab,
  onTabChange,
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
}: Props) {
  const [editingName, setEditingName] = useState(false)
  const editName = () => setEditingName(true)
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop)
  const user = useAppStore(s => s.currentUser)
  const host = useAppStore(s => s.hostId)
  const isHost = !!user && user.id === host
  const share = useContext(ShareContext)
  const latest = useAppStore(s =>
    s.messages.reduce<string | undefined>(
      (last, item) => (item.type === 'text' ? item.id : last),
      undefined,
    ),
  )
  const [lastRead, setLastRead] = useState(latest)
  const activeShare = useAppStore(s =>
    activeShareFor(s.messages, isHost ? undefined : user?.clientId),
  )
  const hasTarget = useAppStore(
    s =>
      s.media.file &&
      s.users.some(
        peer =>
          peer.id !== host &&
          (peer.fileHash !== s.media.file?.fileHash ||
            peer.fileSize !== s.media.file?.fileSize) &&
          !activeShareFor(s.messages, peer.clientId),
      ),
  )
  const changeTab = (next: PanelTab) => {
    if (tab === 'chat' || next === 'chat') setLastRead(latest)
    onTabChange(next)
  }
  const showInfo = tab === 'info'
  return (
    <aside
      aria-label="房间面板"
      inert={desktop && !open}
      className={`cinema-room-panel md:ease-smooth bg-panel relative z-20 flex min-h-0 flex-1 flex-col md:absolute md:inset-y-0 md:right-0 md:w-[var(--sidebar-width)] md:transition-transform md:duration-200 ${open ? 'md:translate-x-0' : 'md:translate-x-full'}`}
    >
      <div className="md:hidden">
        {tab === 'room' && activeShare && (!isHost || !hasTarget) && (
          <button
            className="mobile-room-action"
            onClick={() => share?.showMessage(activeShare.id)}
          >
            {!isHost && activeShare.state.status === 'offered'
              ? '查看影片邀请'
              : '查看分享进度'}{' '}
            · {activeShare.content}
          </button>
        )}
        {tab === 'room' && isHost && hasTarget && canShare && (
          <button
            className="mobile-room-action"
            aria-label="分享当前视频给成员"
            onClick={onShare}
          >
            分享当前影片
          </button>
        )}
        <MobileTabs
          activeTab={tab}
          notice={
            tab !== 'chat'
              ? activeShare && tab !== 'room'
                ? '影片分享'
                : latest && latest !== lastRead
                  ? '新消息'
                  : undefined
              : undefined
          }
          onTabChange={changeTab}
        />
      </div>
      <div
        className={`panel-content pb-safe flex min-h-0 flex-1 flex-col ${tab === 'chat' ? 'overflow-hidden' : 'overflow-y-auto'} md:overflow-y-auto`}
      >
        {user && !desktop && (
          <div
            className={`${showInfo ? 'block' : 'hidden'} shrink-0 px-4 pt-3 md:block`}
          >
            <div className="border-line flex items-center justify-between border-b py-1">
              <span>{user.username}</span>
              <EditNameButton onClick={editName} />
            </div>
          </div>
        )}
        <div
          className={`${tab === 'users' ? 'block' : 'hidden'} md:block md:max-h-[36%] md:overflow-y-auto`}
        >
          <UserList editName={desktop ? editName : undefined} />
        </div>
        <div className="border-line hidden items-center justify-between border-t px-4 py-2 md:flex">
          <h3 className="text-sm font-semibold">聊天</h3>
        </div>
        <ChatPanel
          className={`${tab === 'chat' ? 'flex' : 'hidden'} flex-1 md:flex md:min-h-24`}
          canShare={canShare}
          onShare={onShare}
        />
        <div className={`${showInfo ? 'block' : 'hidden'} md:block`}>
          <SessionInfo />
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
          />
        </div>
      </div>
      {user && editingName && (
        <NameEditor
          nickname={user.username}
          close={() => setEditingName(false)}
        />
      )}
    </aside>
  )
}
