import { useEffect, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import {
  clearLastRoom,
  getClientId,
  getLastRoom,
  getRoomSession,
} from '@/utils/storage'

type LastRoom = { roomId: string; instanceId: string }

export function useLastRoom(enabled: boolean) {
  // On Back, wait for LandingPage to release the seat before checking its deadline.
  const socket = useAppStore(s =>
    s.connected && !s.currentUser ? s.socket : null,
  )
  const [last, setLast] = useState<LastRoom | null>(null)

  useEffect(() => {
    if (!enabled || !socket) return
    let generation = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    function refresh() {
      setLast(null)
      check()
    }

    function check() {
      clearTimeout(timer)
      const version = ++generation
      if (!socket?.connected || document.hidden) return
      const roomId = getLastRoom()
      if (!roomId) return
      const session = getRoomSession(roomId)
      if (!session) return
      const clientId = getClientId()
      const connection = socket.id
      const start = Date.now()
      socket
        .timeout(3000)
        .emit(
          'check_room_resume',
          { roomId, clientId, ...session },
          (error, result) => {
            if (
              version !== generation ||
              !socket.connected ||
              socket.id !== connection ||
              getLastRoom() !== roomId ||
              getClientId() !== clientId
            )
              return
            const current = getRoomSession(roomId)
            if (
              current?.instanceId !== session.instanceId ||
              current.resumeToken !== session.resumeToken
            )
              return
            if (error || result.status !== 'available') {
              setLast(null)
              if (!error && result.status === 'ended') clearLastRoom()
              else timer = setTimeout(refresh, error ? 10000 : 30000)
              return
            }
            // Only the server knows when the last participant left. Subtract
            // transit time without assuming the two devices' clocks agree.
            const remaining =
              result.remainingMs === null
                ? null
                : result.remainingMs - Math.max(0, Date.now() - start)
            if (remaining !== null && remaining <= 0) {
              setLast(null)
              timer = setTimeout(refresh, 1000)
              return
            }
            setLast({ roomId, instanceId: session.instanceId })
            // A periodic check of an occupied room need not unmount the focused button.
            timer =
              remaining === null
                ? setTimeout(check, 60000)
                : setTimeout(refresh, remaining)
          },
        )
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) refresh()
    }
    check()
    window.addEventListener('storage', refresh)
    window.addEventListener('pageshow', restored)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      generation++
      setLast(null)
      clearTimeout(timer)
      window.removeEventListener('storage', refresh)
      window.removeEventListener('pageshow', restored)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, socket])

  return {
    last: enabled && socket ? last : null,
    dismiss: () => {
      if (
        last &&
        getLastRoom() === last.roomId &&
        getRoomSession(last.roomId)?.instanceId === last.instanceId
      )
        clearLastRoom()
      setLast(null)
    },
  }
}
