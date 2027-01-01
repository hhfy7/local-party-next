import { useLayoutEffect, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'

// A handoff and return can be batched into a single render. Invalidate the
// previous host's confirmation at the first loss of the seat.
export function useHostConfirmation<T>() {
  const [selection, setSelection] = useState<T>()
  useLayoutEffect(() => {
    if (selection === undefined) return
    return useAppStore.subscribe((next, previous) => {
      if (
        !next.connected ||
        next.hostId !== previous.hostId ||
        next.currentUser?.id !== next.hostId ||
        next.requestId !== previous.requestId ||
        next.instanceId !== previous.instanceId
      )
        setSelection(undefined)
    })
  }, [selection])
  return [selection, setSelection] as const
}
