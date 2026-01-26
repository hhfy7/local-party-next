import { NameEditor } from './NameEditor'
import type { User } from '@local-party/shared/src/types'

interface SidebarHeaderProps {
  roomId: string
  currentUser: User | null
  isEditingName: boolean
  setIsEditingName: (v: boolean) => void
  tempName: string
  setTempName: (v: string) => void
  handleUpdateName: () => void
  onCopyLink: () => void
  isHost?: boolean
  hasMessages?: boolean
  onClearChat?: () => void
}

export const SidebarHeader = ({
  roomId,
  currentUser,
  isEditingName,
  setIsEditingName,
  tempName,
  setTempName,
  handleUpdateName,
  onCopyLink,
  isHost,
  hasMessages,
  onClearChat,
}: SidebarHeaderProps) => {
  const handleClickClear = () => {
    if (!hasMessages) return // 没有消息时不做事
    onClearChat?.()
  }

  return (
    <div className="sticky top-0 z-10 shrink-0 border-b border-gray-100 bg-white/50 p-6 backdrop-blur-xl">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-xl font-black tracking-tight text-gray-900">
          Room{' '}
          <span className="ml-1 rounded-lg bg-indigo-50 px-2 py-0.5 font-mono text-lg text-indigo-600">
            {roomId}
          </span>
        </h2>
        <div className="flex items-center gap-2">
          {/* 清空聊天记录按钮（仅房主可见） */}
          {isHost && (
            <button
              onClick={handleClickClear}
              className={`group rounded-xl p-2.5 shadow-sm ring-1 ring-gray-100 transition-all active:scale-95 ${
                hasMessages
                  ? 'text-gray-400 hover:bg-red-50 hover:text-red-600'
                  : 'cursor-not-allowed text-gray-200'
              }`}
              title={hasMessages ? '清空聊天记录' : '暂无聊天记录'}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="h-5 w-5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
                />
              </svg>
            </button>
          )}
          <button
            onClick={onCopyLink}
            className="rounded-xl p-2.5 text-gray-400 shadow-sm ring-1 ring-gray-100 transition-all hover:bg-indigo-50 hover:text-indigo-600 active:scale-95"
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
                d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
              />
            </svg>
          </button>
        </div>
      </div>
      <NameEditor
        currentUser={currentUser}
        isEditing={isEditingName}
        setIsEditing={setIsEditingName}
        tempName={tempName}
        setTempName={setTempName}
        onConfirm={handleUpdateName}
      />
    </div>
  )
}
