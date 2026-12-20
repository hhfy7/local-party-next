import { createContext } from 'react'
import type {
  ClientToServerEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import {
  inputUrl,
  type VideoLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import { canPublish, publicationIntent, type Publication } from './localMedia'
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

type Choice = Omit<
  Parameters<ClientToServerEvents['select_video']>[0],
  'revision'
>

export async function selectVideo(
  intent: NonNullable<Publication>,
  choice: Choice,
): Promise<Reply> {
  const state = useAppStore.getState()
  if (!state.socket || !canPublish(intent, state))
    return {
      success: false,
      code: 'invalid_media',
      error: '房间已变化，请重新选片',
    }
  return state.socket.timeout(23000).emitWithAck('select_video', {
    ...choice,
    revision: intent.revision,
  })
}

export const OnlineSelection = createContext({
  selectVideo,
  publishing: false,
})

// Neither a chat summary nor a saved queue entry is a playback credential.
export async function selectFromLink(
  commit: typeof selectVideo,
  link: VideoLink,
  messageId?: string,
) {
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
  return commit(intent, {
    candidateId: candidate.candidateId,
    partId: link.partId,
  })
}
