import { useState } from 'react'
import { ROOM_CAPACITY, type User } from '@local-party/shared'
import type { usePlaybackAttention } from './usePlaybackAttention'
import { AttentionButton } from './AttentionButton'
import { MemberActions, type MemberAction } from './MemberActions'
import { UserItem } from '@/features/room/UserItem'
import { useAppStore } from '@/stores/useAppStore'

export function UserList({
  queued = 0,
  arrivals,
  attention,
  onLocate,
  onInteract,
  ready,
}: {
  queued?: number
  arrivals: readonly User[]
  onInteract: () => void
  ready: number | null
  attention: ReturnType<typeof usePlaybackAttention>
  onLocate: () => void
}) {
  const [target, setTarget] = useState<{ id: string; action: MemberAction }>()
  const [pending, setPending] = useState(false)
  const users = useAppStore(s => s.users)
  const currentUserId = useAppStore(s => s.currentUser?.id)
  const hostId = useAppStore(s => s.hostId)
  return (
    <div role="group" aria-label="房间成员" className="member-list">
      <div className="member-heading">
        <h2 tabIndex={-1} className="text-sm font-semibold">
          成员
        </h2>
        {users.length > 2 && attention.label && (
          <AttentionButton label={attention.label} onOpen={onLocate} />
        )}
        <span className="member-count">
          {ready !== null
            ? `${ready}/${users.length} 可播放`
            : `${users.length}/${ROOM_CAPACITY}`}
        </span>
      </div>
      {users.map(user => (
        <UserItem
          key={user.clientId}
          user={user}
          attention={attention.affected.includes(user)}
          arrived={arrivals.some(a => a.id === user.id)}
          isHost={user.id === hostId}
          isMe={user.id === currentUserId}
          onInteract={onInteract}
        >
          {currentUserId === hostId && currentUserId !== user.id && (
            <MemberActions
              key={user.id}
              user={user}
              queued={queued}
              action={target?.id === user.id ? target.action : undefined}
              open={action => {
                onInteract()
                setTarget({ id: user.id, action })
              }}
              close={() => setTarget(undefined)}
              pending={pending}
              setPending={setPending}
            />
          )}
        </UserItem>
      ))}
    </div>
  )
}
