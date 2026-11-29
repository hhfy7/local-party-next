import { MobileTabs } from '@/components/MobileTabs'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { UserItem } from '@/components/chat/UserItem'
import { SidebarHeader } from './SidebarHeader'
import { SubtitlePicker } from './SubtitlePicker'
import { useAppStore } from '@/stores/useAppStore'
import type { User } from '@local-party/shared/src/types'
import type { useP2PManager } from '@/hooks/useP2PManager'

interface MobileViewProps {
  activeTab: 'chat' | 'users' | 'info'
  onTabChange: (tab: 'chat' | 'users' | 'info') => void
  users: User[]
  currentUser: User | null
  hostId: string | null
  isHost: boolean
  roomId: string
  roomName: string
  chatDraft: string
  onChatDraftChange: (value: string) => void
  onClearChat: () => void
  onUploadSubtitle: (file: File) => void
  subtitleName: string | null
  fileObject: File | null
  videoUrl: string | null
  p2p: ReturnType<typeof useP2PManager>
  isP2PVideo: boolean
  pickFile: () => void
  showSaveFilePicker: (file: File) => void
}

export const MobileView = ({
  activeTab,
  onTabChange,
  users,
  currentUser,
  hostId,
  isHost,
  roomId,
  roomName,
  chatDraft,
  onChatDraftChange,
  onClearChat,
  onUploadSubtitle,
  subtitleName,
  fileObject,
  videoUrl,
  p2p,
  isP2PVideo,
  pickFile,
  showSaveFilePicker,
}: MobileViewProps) => {
  const hasMessages = useAppStore(state => state.messages.length > 0)
  return (
    <div className="relative z-20 flex min-h-0 flex-1 flex-col bg-white shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.1)] md:hidden">
      <div className="flex h-full flex-col">
        <MobileTabs activeTab={activeTab} onTabChange={onTabChange} />

        <div
          className={`pb-safe min-h-0 flex-1 ${
            activeTab === 'chat' ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {activeTab === 'chat' && (
            <ChatPanel
              className="h-full"
              draft={chatDraft}
              onDraftChange={onChatDraftChange}
              isHost={isHost}
              hasFile={!!fileObject}
              onShareClick={() => p2p.actions.shareFile(fileObject)}
            />
          )}

          {activeTab === 'users' && (
            <div className="flex flex-col gap-3 p-4">
              {users.map(u => (
                <UserItem
                  key={u.id}
                  user={u}
                  isHost={u.id === hostId}
                  isMe={u.id === currentUser?.id}
                  amIHost={isHost}
                  host={users.find(user => user.id === hostId)}
                  variant="vertical"
                />
              ))}
            </div>
          )}

          {activeTab === 'info' && (
            <div className="h-full bg-gray-50/50">
              <SidebarHeader
                roomId={roomId}
                roomName={roomName}
                currentUser={currentUser}
              />
              <div className="flex flex-col gap-3 p-6">
                {/* P2P Export Button (Mobile) */}
                {isP2PVideo && fileObject && (
                  <button
                    onClick={() => showSaveFilePicker(fileObject)}
                    className="w-full rounded-2xl bg-indigo-600 py-4 font-bold text-white shadow-md active:scale-95"
                  >
                    💾 保存视频到本地
                  </button>
                )}

                {/* 清空聊天记录按钮（仅房主可见） */}
                {isHost && (
                  <button
                    onClick={onClearChat}
                    disabled={!hasMessages}
                    className={`w-full rounded-2xl border py-4 font-bold shadow-sm transition-all active:scale-95 ${
                      hasMessages
                        ? 'border-red-200 bg-red-50 text-red-600 hover:bg-red-100'
                        : 'cursor-not-allowed border-gray-200 bg-gray-50 text-gray-400'
                    }`}
                  >
                    🗑️ 清空聊天记录
                  </button>
                )}

                {/* 手机端独有的更换视频按钮 */}
                {videoUrl && (
                  <div className="flex flex-col gap-3">
                    {isHost && (
                      <SubtitlePicker
                        name={subtitleName}
                        onSelect={onUploadSubtitle}
                      />
                    )}
                    {isHost && (
                      <button
                        onClick={() => p2p.actions.shareFile(fileObject)}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-indigo-50 py-4 font-bold text-indigo-600 shadow-sm transition-all active:scale-95"
                      >
                        <svg
                          className="h-5 w-5"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
                          />
                        </svg>
                        分享视频给成员
                      </button>
                    )}

                    <button
                      onClick={pickFile}
                      className="w-full rounded-2xl border border-gray-200 bg-white py-4 font-bold text-gray-700 shadow-sm"
                    >
                      更换视频源
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
