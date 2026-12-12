import { useEffect } from 'react'
import { useAppStore } from '@/stores/useAppStore'
import { cancelRoomRequest } from '@/features/room/roomRequests'
import { RoomEntry } from '@/features/room/RoomEntry'

export function LandingPage() {
  const connect = useAppStore(s => s.connect)
  const leaveRoom = useAppStore(s => s.leaveRoom)
  useEffect(() => {
    connect()
    leaveRoom()
    return cancelRoomRequest
  }, [connect, leaveRoom])
  return <RoomEntry />
}
