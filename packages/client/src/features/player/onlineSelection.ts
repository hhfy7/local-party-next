import { MediaError } from './publicRequest'
import { readEdition, type Edition } from './directContentId'
import { confirmedFiles, probePublicVideo } from './externalPlayback'
import { createContext } from 'react'
import type {
  ClientToServerEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import {
  inputUrl,
  isExternalSite,
  probeFailures,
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
  'revision' | 'duration' | 'contentId' | 'probeError'
> & {
  probe?: {
    url: string
    current?: () => boolean
  }
}

export async function selectVideo(
  intent: NonNullable<Publication>,
  { probe, ...choice }: Choice,
): Promise<Reply> {
  const state = useAppStore.getState()
  if (!state.socket || !canPublish(intent, state))
    return {
      success: false,
      code: 'invalid_media',
      error: '房间已变化，请重新选片',
    }
  let duration: number | undefined
  let edition: Edition | undefined
  if (probe) {
    const controller = new AbortController()
    const current = () =>
      canPublish(intent, useAppStore.getState()) && probe.current?.() !== false
    const unsubscribe = useAppStore.subscribe(() => {
      if (!current()) controller.abort()
    })
    try {
      const deadline = performance.now() + 25000
      edition = await readEdition(probe.url, controller.signal)
      controller.signal.throwIfAborted()
      if (!current()) throw new Error()
      duration = await probePublicVideo(
        probe.url,
        controller.signal,
        Math.max(0, deadline - performance.now()),
        edition?.files,
      )
    } catch (error) {
      const probeError =
        error instanceof MediaError &&
        error.reason !== 'unverified' &&
        error.reason !== 'removed'
          ? error.reason
          : 'load'
      if (!controller.signal.aborted && current())
        state.socket.emit(
          'select_video',
          { ...choice, revision: intent.revision, probeError },
          () => {},
        )
      return {
        success: false,
        code: 'source_unavailable',
        error: probeFailures[probeError],
      }
    } finally {
      controller.abort()
      unsubscribe()
    }
    if (
      !canPublish(intent, useAppStore.getState()) ||
      probe.current?.() === false
    )
      return {
        success: false,
        code: 'invalid_media',
        error: '房间已变化，请重新选片',
      }
  }
  // media_updated arrives before the select_video acknowledgement.
  const unsubscribe =
    edition &&
    useAppStore.subscribe(({ media }) => {
      const source = media.source
      if (
        media.revision === intent.revision + 1 &&
        source?.kind === 'online' &&
        source.player === 'native' &&
        source.stream.url === probe?.url &&
        source.stream.contentId === edition.id
      )
        confirmedFiles.set(source.stream, edition.files)
    })
  try {
    return await state.socket.timeout(23000).emitWithAck('select_video', {
      ...choice,
      ...(duration && { duration }),
      ...(edition && { contentId: edition.id }),
      revision: intent.revision,
    })
  } finally {
    unsubscribe?.()
  }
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
    return {
      success: false,
      error: '这个分集已不可用，请重新选片',
    } as const
  return commit(intent, {
    candidateId: candidate.candidateId,
    partId: link.partId,
    ...(isExternalSite(candidate.provider.id) && {
      probe: {
        url: candidate.videoId,
        current: () =>
          !messageId ||
          useAppStore.getState().messages.some(m => m.id === messageId),
      },
    }),
  })
}
