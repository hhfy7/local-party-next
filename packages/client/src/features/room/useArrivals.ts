import type { User } from '@local-party/shared'
import { useLayoutEffect, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'

// Lives with ActiveRoom, not the panel. An occupied seat can change socket ID
// or disappear temporarily. Only the first confirmed visit is an arrival.
export function useArrivals(): readonly User[] {
  const [arrivals, setArrivals] = useState<readonly User[]>([])
  useLayoutEffect(() => {
    const seen = new Set(useAppStore.getState().users.map(u => u.clientId))
    let timer: number | undefined
    let showing: User[] = []
    let started = 0
    function clear() {
      if (!showing.length) return
      window.clearTimeout(timer)
      showing = []
      setArrivals(showing)
    }
    function onVisibility() {
      if (document.hidden) clear()
    }
    document.addEventListener('visibilitychange', onVisibility)
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      const { users, currentUser, socket } = state
      if (!state.connected || state.requestId !== previous.requestId) {
        clear()
        for (const user of users) seen.add(user.clientId)
        return
      }
      if (users === previous.users) return
      const added = users.filter(user => {
        if (user.awaitingReceipt || seen.has(user.clientId)) return false
        seen.add(user.clientId)
        return currentUser?.clientId !== user.clientId
      })
      // Retire a stale batch before incorporating a new confirmation in
      // the same snapshot. A renamed or disconnected seat never counts twice.
      if (
        showing.some(
          a => !users.some(u => u.id === a.id && u.username === a.username),
        )
      )
        clear()
      if (
        added.length &&
        !document.hidden &&
        socket?.connected &&
        currentUser?.id === socket.id
      ) {
        // Keep the first arrival immediate. Confirmations in the same
        // entrance share its greeting, without restarting its animation.
        const now = performance.now()
        if (showing.length && now - started < 900) {
          showing = [...showing, ...added]
        } else {
          showing = added
          started = now
          window.clearTimeout(timer)
          timer = window.setTimeout(clear, 2300)
        }
        setArrivals(showing)
      }
    })
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [])
  return arrivals
}
