import { useEffect } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { RoomEntry } from '@/features/room/RoomEntry'

export function LandingPage() {
  const connect = useAppStore(s => s.connect)
  const cancelRoomRequest = useAppStore(s => s.cancelRoomRequest)
  const leaveRoom = useAppStore(s => s.leaveRoom)
  useEffect(() => {
    connect()
    leaveRoom('back')
    return cancelRoomRequest
  }, [connect, leaveRoom, cancelRoomRequest])
  return <RoomEntry />
}
