import { useLayoutEffect, useRef, useState } from 'react'
import { ROOM_CAPACITY, type User } from '@local-party/shared'
import { motionAllowed, playFeedback } from '@/components/ui/motion'
import type { usePlaybackAttention } from './usePlaybackAttention'
import { AttentionButton } from './AttentionButton'
import { MemberActions, type MemberAction } from './MemberActions'
import { UserItem } from '@/features/room/UserItem'
import { useAppStore } from '@/stores/useAppStore'

// The old host's confirmation disappears in the same commit as the change
// of roles. Capture visible rows before that changes the list's geometry.
function useHostExchange(hostId: string | null) {
  const list = useRef<HTMLDivElement>(null)
  const before = useRef(new Map<HTMLElement, number>())
  useLayoutEffect(
    () =>
      useAppStore.subscribe((next, prev) => {
        if (next.hostId === prev.hostId) return
        before.current.clear()
        const node = list.current
        if (
          !node?.offsetWidth ||
          node.closest('[inert]') ||
          !motionAllowed() ||
          !prev.connected ||
          !next.connected ||
          prev.requestId !== next.requestId ||
          !prev.users.some(u => u.id === next.hostId) ||
          !next.users.some(u => u.id === prev.hostId)
        )
          return
        const bounds = node.parentElement!.getBoundingClientRect()
        for (const row of node.querySelectorAll<HTMLElement>('.member-card')) {
          const rect = row.getBoundingClientRect()
          if (rect.bottom > bounds.top && rect.top < bounds.bottom)
            before.current.set(row, rect.top)
        }
      }),
    [],
  )
  useLayoutEffect(() => {
    const positions = before.current
    if (!positions.size) return
    const bounds = list.current!.parentElement!.getBoundingClientRect()
    const moved = []
    for (const [row, top] of positions) {
      const rect = row.getBoundingClientRect()
      const dy = top - rect.top
      if (dy && rect.bottom > bounds.top && rect.top < bounds.bottom)
        moved.push({ row, dy })
    }
    positions.clear()
    const stops = moved.map(({ row, dy }) =>
      playFeedback(
        row,
        [
          { translate: '0 ' + dy + 'px', opacity: 0.55 },
          { translate: '0 0', opacity: 1 },
        ],
        {
          id: 'member-exchange',
          duration: 260,
          easing: 'cubic-bezier(.2,.8,.25,1)',
        },
      ),
    )
    return () => stops.forEach(stop => stop?.())
  }, [hostId])
  return list
}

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
  const list = useHostExchange(hostId)
  const host = users.find(user => user.id === hostId)
  const ordered = host ? [host, ...users.filter(user => user !== host)] : users
  // A host who gets control back must open a fresh confirmation.
  if (target && currentUserId !== hostId) setTarget(undefined)
  return (
    <div ref={list} role="group" aria-label="房间成员" className="member-list">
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
      {ordered.map(user => (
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
