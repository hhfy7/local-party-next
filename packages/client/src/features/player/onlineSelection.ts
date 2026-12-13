import type { Reply, VideoCandidate } from '@local-party/shared'
import { videoUrl, type VideoLink } from '@local-party/shared/videoLinks'
import type { AppState } from '@/stores/useAppStore'

type RoomSocket = NonNullable<AppState['socket']>

export function identifyVideo(
  socket: RoomSocket,
  link: VideoLink,
): Promise<Reply<{ candidate: VideoCandidate }>> {
  return socket.timeout(12000).emitWithAck('identify_video', videoUrl(link))
}

export function selectVideo(
  socket: RoomSocket,
  candidateId: string,
  partId: string,
  revision: number,
  options: { episodeIndex?: number; continuous?: boolean } = {},
): Promise<Reply> {
  return socket.timeout(23000).emitWithAck('select_video', {
    ...options,
    candidateId,
    partId,
    revision,
  })
}
