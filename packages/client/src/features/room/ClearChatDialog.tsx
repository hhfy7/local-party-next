import { useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { isActiveShare } from '@local-party/shared'
import { Dialog } from '@/components/ui/Dialog'

function ClearChatDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void
  onConfirm: () => void
}) {
  const active = useAppStore(s => s.messages.some(isActiveShare))
  return (
    <Dialog title="清空聊天记录？" onCancel={onClose}>
      {active && (
        <p className="text-muted mb-3 text-sm">进行中的分享会保留。</p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          autoFocus
          onClick={onClose}
          className="bg-raised text-body hover:bg-line min-h-11 flex-1 rounded-lg"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-11 flex-1 rounded-lg bg-red-700 text-white hover:bg-red-800"
        >
          清空
        </button>
      </div>
    </Dialog>
  )
}

export function ClearChatButton() {
  const host = useAppStore(
    s => !!s.currentUser && s.hostId === s.currentUser.id,
  )
  const hasMessages = useAppStore(s =>
    s.messages.some(item => !isActiveShare(item)),
  )
  const socket = useAppStore(s => s.socket)
  const [clear, setClear] = useState(false)
  return (
    <>
      {host && hasMessages && (
        <button
          aria-label="清空聊天记录"
          title="清空聊天记录"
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
      {clear && host && (
        <ClearChatDialog
          onClose={() => setClear(false)}
          onConfirm={() => {
            if (socket?.connected) socket.emit('clear_chat_history')
            setClear(false)
          }}
        />
      )}
    </>
  )
}
