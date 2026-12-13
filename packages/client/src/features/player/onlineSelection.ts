import type { Reply, VideoCandidate } from '@local-party/shared'
import type { AppState } from '@/stores/useAppStore'

type RoomSocket = NonNullable<AppState['socket']>

export function identifyVideo(
  socket: RoomSocket,
  link: string,
): Promise<Reply<{ candidate: VideoCandidate }>> {
  return socket.timeout(12000).emitWithAck('identify_video', link)
}

export function selectVideo(
  socket: RoomSocket,
  candidateId: string,
  partId: string,
  revision: number,
): Promise<Reply> {
  return socket.timeout(12000).emitWithAck('select_video', {
    candidateId,
    partId,
    revision,
  })
}
