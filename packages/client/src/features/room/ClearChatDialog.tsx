import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { useHostConfirmation } from './useHostConfirmation'
import { useAppStore } from '@/stores/useAppStore'
import { isActiveShare } from '@local-party/shared'
import { Button } from '@/components/ui/CinemaUI'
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
    <Dialog
      sheet
      title="清空聊天记录？"
      description={
        <>
          将清空所有成员的聊天记录，无法恢复。
          {active && <span className="block">进行中的分享会保留。</span>}
        </>
      }
      onCancel={onClose}
    >
      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-[6rem_6rem] md:justify-end">
        <Button type="button" autoFocus onClick={onClose}>
          取消
        </Button>
        <Button type="button" variant="danger" onClick={onConfirm}>
          确定
        </Button>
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
  const connected = useAppStore(s => s.connected && s.socket?.id === s.hostId)
  const [clear, setClear] = useHostConfirmation<true>()
  return (
    <>
      {host && hasMessages && (
        <button
          aria-label="清空聊天记录"
          title="清空聊天记录"
          aria-haspopup="dialog"
          disabled={!connected}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            setClear(true)
          }}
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
      <OverlayPresence>
        {clear && host && (
          <ClearChatDialog
            onClose={() => setClear(undefined)}
            onConfirm={() => {
              if (socket?.connected) socket.emit('clear_chat_history')
              setClear(undefined)
            }}
          />
        )}
      </OverlayPresence>
    </>
  )
}
