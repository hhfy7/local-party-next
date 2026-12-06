import { UserItem } from '@/features/room/UserItem'
import { useAppStore } from '@/stores/useAppStore'

export function UserList() {
  const users = useAppStore(s => s.users)
  const currentUserId = useAppStore(s => s.currentUser?.id)
  const hostId = useAppStore(s => s.hostId)
  const host = users.find(user => user.id === hostId)
  return (
    <div
      aria-label="房间成员"
      className="flex flex-col gap-3 p-4 md:flex-row md:gap-2 md:overflow-x-auto md:border-b md:border-gray-100"
    >
      {users.map(user => (
        <UserItem
          key={user.clientId}
          user={user}
          isHost={user.id === hostId}
          isMe={user.id === currentUserId}
          amIHost={currentUserId === hostId}
          host={host}
        />
      ))}
    </div>
  )
}
