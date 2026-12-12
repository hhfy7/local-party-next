import { ROOM_CAPACITY } from '@local-party/shared'
import { UserItem } from '@/features/room/UserItem'
import { useAppStore } from '@/stores/useAppStore'

export function UserList({
  editName,
  ready,
}: {
  editName?: () => void
  ready: number | null
}) {
  const users = useAppStore(s => s.users)
  const currentUserId = useAppStore(s => s.currentUser?.id)
  const hostId = useAppStore(s => s.hostId)
  return (
    <div
      role="group"
      aria-label="房间成员"
      className="member-list flex flex-col gap-2 px-4 pt-3 pb-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">成员</h2>
        <span className="text-muted text-xs">
          {ready !== null
            ? `${ready}/${users.length} 可播放`
            : `${users.length}/${ROOM_CAPACITY}`}
        </span>
      </div>
      {users.map(user => (
        <UserItem
          key={user.clientId}
          user={user}
          isHost={user.id === hostId}
          isMe={user.id === currentUserId}
          amIHost={currentUserId === hostId}
          editName={editName}
        />
      ))}
    </div>
  )
}
