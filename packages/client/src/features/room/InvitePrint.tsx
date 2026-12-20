import { INVITATION_CARD } from '@local-party/shared'
import { cover } from './invitationCard'
import './invite.css'
export function InvitePrint({ roomId }: { roomId: string }) {
  const { title, description, alt } = INVITATION_CARD
  return (
    <div className="invite-print">
      <img src={cover} alt={alt} width="1200" height="630" />
      <div>
        <strong>{title}</strong>
        <span>
          房间号 <bdi>{roomId}</bdi>
        </span>
        <p>{description}</p>
      </div>
    </div>
  )
}
