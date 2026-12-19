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
  return (
    <RoomEntry
      onQuickStart={(candidate, { requestId, instanceId, media }) => {
        const state = useAppStore.getState()
        if (
          state.requestId === requestId &&
          state.instanceId === instanceId &&
          state.hostId === state.currentUser?.id &&
          !state.media.source &&
          state.media.revision === media.revision
        )
          useAppStore.setState({
            quickStart: { candidate, requestId, revision: media.revision },
          })
      }}
    />
  )
}
