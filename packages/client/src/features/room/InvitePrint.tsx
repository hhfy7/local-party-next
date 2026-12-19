import { title, description, cover } from './invitationCard'
import './invite.css'
export function InvitePrint({ roomId }: { roomId: string }) {
  return (
    <div className="invite-print">
      <img src={cover} alt="晴海与灯塔" width="1200" height="630" />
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
