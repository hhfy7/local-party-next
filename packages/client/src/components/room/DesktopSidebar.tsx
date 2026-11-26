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
  // Name Editor Props
  isEditingName: boolean
  setIsEditingName: (v: boolean) => void
  tempName: string
  setTempName: (v: string) => void
  handleUpdateName: () => void
  // Subtitle Props
  onUploadSubtitle?: (file: File) => void
  subtitleName?: string | null
}

export const DesktopSidebar = ({
  isSidebarOpen,
  roomId,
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
  isEditingName,
  setIsEditingName,
  tempName,
  setTempName,
  handleUpdateName,
  onUploadSubtitle,
  subtitleName,
}: DesktopSidebarProps) => {
  const {
    socket,
    messages,
    triggerClearChatConfirm,
    setTriggerClearChatConfirm,
  } = useAppStore()

  const handleClearChat = () => {
    if (!isHost) return
    setTriggerClearChatConfirm(true)
  }

  const confirmClearChat = () => {
    if (!socket) return
    socket.emit('clear_chat_history')
    setTriggerClearChatConfirm(false)
  }

  const cancelClearChat = () => {
    setTriggerClearChatConfirm(false)
  }

  return (
    <>
      {/* 确认对话框 - 基于窗口 */}
      {triggerClearChatConfirm && isHost && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="animate-in fade-in zoom-in-95 mx-4 w-full max-w-xs rounded-2xl bg-white p-5 shadow-2xl duration-200">
            <p className="mb-5 text-center text-gray-900">
              确定要清空所有聊天记录吗？
            </p>
            <div className="flex gap-3">
              <button
                onClick={cancelClearChat}
                className="flex-1 rounded-xl bg-gray-100 px-4 py-2.5 text-gray-700 transition-colors hover:bg-gray-200 active:scale-95"
              >
                取消
              </button>
              <button
                onClick={confirmClearChat}
                className="flex-1 rounded-xl bg-red-500 px-4 py-2.5 text-white transition-colors hover:bg-red-600 active:scale-95"
              >
                清空
              </button>
            </div>
          </div>
        </div>
      )}
      <div
        className={`relative z-20 hidden flex-col bg-white shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.1)] transition-all duration-500 md:flex md:shadow-[0_0_40px_-10px_rgba(0,0,0,0.1)] ${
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
            isEditingName={isEditingName}
            setIsEditingName={setIsEditingName}
            tempName={tempName}
            setTempName={setTempName}
            handleUpdateName={handleUpdateName}
            isHost={isHost}
            hasMessages={messages.length > 0}
            onClearChat={handleClearChat}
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
    </>
  )
}
