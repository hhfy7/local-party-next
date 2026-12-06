import { ROOM_CAPACITY } from '@local-party/shared'
import { UserItem } from '@/features/room/UserItem'
import { useAppStore } from '@/stores/useAppStore'

export function UserList({ editName }: { editName?: () => void }) {
  const users = useAppStore(s => s.users)
  const currentUserId = useAppStore(s => s.currentUser?.id)
  const hostId = useAppStore(s => s.hostId)
  const file = useAppStore(s => s.media.file)
  const matched =
    file &&
    users.filter(
      u => u.fileHash === file.fileHash && u.fileSize === file.fileSize,
    ).length
  const host = users.find(user => user.id === hostId)
  return (
    <div
      aria-label="房间成员"
      className="member-list flex flex-col gap-2 px-4 pt-3 pb-3"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">成员</h3>
        <span className="text-muted text-xs">
          {file
            ? `${matched}/${users.length} 就绪`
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
          host={host}
        />
      ))}
    </div>
  )
}
