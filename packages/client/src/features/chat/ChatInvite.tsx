import { useState } from 'react'
import { Button } from '@/components/ui/CinemaUI'
import { Dialog } from '@/components/ui/Dialog'
import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { InvitePrint } from '@/features/room/InvitePrint'
import type { chatInvitation } from '@/features/room/roomLink'
import { useAppStore } from '@/stores/useAppStore'

export function ChatInvite({
  invite,
}: {
  invite: NonNullable<ReturnType<typeof chatInvitation>>
}) {
  const [open, setOpen] = useState(false)
  const sameRoom = useAppStore(s => s.roomId === invite.roomId)
  const session = useAppStore(s => s.instanceId)
  const expired = invite.instanceId && invite.instanceId !== session
  return (
    <div className="chat-invite">
      <InvitePrint roomId={invite.roomId} />
      {sameRoom ? (
        <span>{expired ? '原场次已结束' : '已在这个房间'}</span>
      ) : (
        <Button
          aria-haspopup="dialog"
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            setOpen(true)
          }}
        >
          查看邀请
        </Button>
      )}
      <OverlayPresence>
        {open && !sameRoom && (
          <Dialog
            sheet
            title="放映邀请"
            description="邀请将在新标签页打开，当前房间会保留。"
            onCancel={() => setOpen(false)}
          >
            <div className="invite-panel my-4">
              <InvitePrint roomId={invite.roomId} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Button autoFocus onClick={() => setOpen(false)}>
                取消
              </Button>
              <a
                className="cinema-button cinema-button--primary"
                href={invite.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
              >
                打开邀请
              </a>
            </div>
          </Dialog>
        )}
      </OverlayPresence>
    </div>
  )
}
