import type { Reply, VideoCandidate } from '@local-party/shared'
import {
  inputUrl,
  type VideoLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import { canPublish, publicationIntent } from './localMedia'
import { useAppStore, type AppState } from '@/stores/useAppStore'

type RoomSocket = NonNullable<AppState['socket']>

export function identifyVideo(
  socket: RoomSocket,
  link: VideoInput,
): Promise<Reply<{ candidate: VideoCandidate }>> {
  return socket
    .timeout('code' in link ? 16000 : 12000)
    .emitWithAck('identify_video', inputUrl(link))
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

// Neither a chat summary nor a saved queue entry is a playback credential.
export async function selectFromLink(link: VideoLink, messageId?: string) {
  const state = useAppStore.getState()
  const { socket } = state
  const intent = publicationIntent(state)
  if (!socket || !intent) return
  const result = await identifyVideo(socket, link)
  const latest = useAppStore.getState()
  if (
    !canPublish(intent, latest) ||
    (messageId && !latest.messages.some(m => m.id === messageId))
  )
    return
  if (!result.success) return result
  const { candidate } = result
  if (
    candidate.videoId !== link.videoId ||
    candidate.provider.id !== link.provider.id ||
    !candidate.parts.some(p => p.id === link.partId)
  )
    return { success: false, error: '这个分集已不可用，请重新选片' } as const
  return selectVideo(
    socket,
    candidate.candidateId,
    link.partId,
    intent.revision,
  )
}
