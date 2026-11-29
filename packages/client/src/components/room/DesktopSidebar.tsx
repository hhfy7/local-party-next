import { ChatPanel } from '@/components/chat/ChatPanel'
import { SidebarHeader } from './SidebarHeader'
import { UserList } from './UserList'
import { VideoActions } from './VideoActions'
import type { User } from '@local-party/shared/src/types'
import type { useP2PManager } from '@/hooks/useP2PManager'
import { useAppStore } from '@/stores/useAppStore'

interface DesktopSidebarProps {
  isSidebarOpen: boolean
  roomId: string
  roomName: string
  chatDraft: string
  onChatDraftChange: (value: string) => void
  onClearChat: () => void
  currentUser: User | null
  users: User[]
  hostId: string | null
  isHost: boolean
  fileObject: File | null
  videoUrl: string | null
  p2p: ReturnType<typeof useP2PManager>
  isP2PVideo: boolean
  pickFile: () => void
  showSaveFilePicker: (file: File) => void
  // Subtitle Props
  onUploadSubtitle?: (file: File) => void
  subtitleName?: string | null
}

export const DesktopSidebar = ({
  isSidebarOpen,
  roomId,
  roomName,
  chatDraft,
  onChatDraftChange,
  onClearChat,
  currentUser,
  users,
  hostId,
  isHost,
  fileObject,
  videoUrl,
  p2p,
  isP2PVideo,
  pickFile,
  showSaveFilePicker,
  onUploadSubtitle,
  subtitleName,
}: DesktopSidebarProps) => {
  const hasMessages = useAppStore(state => state.messages.length > 0)
  return (
    <div
      inert={!isSidebarOpen}
      className={`relative z-20 hidden flex-col bg-white shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.1)] transition-all duration-150 md:flex md:shadow-[0_0_40px_-10px_rgba(0,0,0,0.1)] ${
        isSidebarOpen
          ? 'md:w-80 md:flex-none md:translate-x-0 md:opacity-100'
          : 'md:w-0 md:flex-none md:translate-x-20 md:overflow-hidden md:opacity-0'
      }`}
    >
      <div className="flex h-full flex-col">
        {/* Header */}
        <SidebarHeader
          roomId={roomId}
          currentUser={currentUser}
          roomName={roomName}
          isHost={isHost}
          hasMessages={hasMessages}
          onClearChat={onClearChat}
        />

        {/* User List (Horizontal) */}
        <UserList
          users={users}
          currentUser={currentUser}
          hostId={hostId}
          isHost={isHost}
        />

        {/* Chat */}
        <ChatPanel
          className="min-h-0 flex-1"
          draft={chatDraft}
          onDraftChange={onChatDraftChange}
          isHost={isHost}
          hasFile={!!fileObject}
          onShareClick={() => p2p.actions.shareFile(fileObject)}
        />

        {/* Change Video Button */}
        <VideoActions
          isHost={isHost}
          videoUrl={videoUrl}
          isP2PVideo={isP2PVideo}
          subtitleName={subtitleName}
          onUploadSubtitle={onUploadSubtitle}
          showSaveFilePicker={showSaveFilePicker}
          pickFile={pickFile}
          fileObject={fileObject}
        />
      </div>
    </div>
  )
}
