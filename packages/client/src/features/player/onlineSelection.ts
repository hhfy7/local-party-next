import { directContentId } from './directContentId'
import { probePublicVideo } from './externalPlayback'
import {
  versionFailure,
  loadFailure,
  seekFailure,
  decodeFailure,
} from '@local-party/shared/videoLinks'
import { createContext } from 'react'
import type {
  ClientToServerEvents,
  Reply,
  VideoCandidate,
} from '@local-party/shared'
import {
  inputUrl,
  isVersionedSite,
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
  const url = inputUrl(link)
  const input =
    'partId' in link &&
    isVersionedSite(link.provider.id) &&
    link.partId !== 'main'
      ? { url, partId: link.partId }
      : url
  return socket
    .timeout('code' in link ? 16000 : 12000)
    .emitWithAck('identify_video', input)
}

type Choice = Omit<
  Parameters<ClientToServerEvents['select_video']>[0],
  'revision' | 'duration' | 'contentId' | 'probeError'
> & {
  probe?: {
    options: NonNullable<VideoCandidate['probes']>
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
  let contentId: string | undefined
  let partId = choice.partId
  if (probe) {
    // Alternate encodes share the original confirmation's waiting budget.
    const deadline = performance.now() + 25_000
    const controller = new AbortController()
    const unsubscribe = useAppStore.subscribe(s => {
      if (!canPublish(intent, s) || probe.current?.() === false)
        controller.abort()
    })
    try {
      for (const [index, option] of probe.options.entries()) {
        const remaining = deadline - performance.now()
        if (remaining <= 0 || probe.current?.() === false)
          throw new Error(loadFailure)
        controller.signal.throwIfAborted()
        partId = option.partId
        try {
          const optionDeadline =
            performance.now() + remaining / (probe.options.length - index)
          contentId =
            partId === 'main'
              ? await directContentId(option.url, controller.signal).catch(
                  () => undefined,
                )
              : undefined
          controller.signal.throwIfAborted()
          if (probe.current?.() === false) throw new Error(loadFailure)
          duration = await probePublicVideo(
            option.url,
            controller.signal,
            Math.max(0, optionDeadline - performance.now()),
            contentId,
          )
          break
        } catch (error) {
          if (index + 1 === probe.options.length || controller.signal.aborted)
            throw error
        }
      }
    } catch (error) {
      const message =
        error instanceof Error && !controller.signal.aborted
          ? error.message
          : loadFailure
      if (
        !controller.signal.aborted &&
        canPublish(intent, useAppStore.getState()) &&
        probe.current?.() !== false
      ) {
        const probeError =
          message === seekFailure
            ? 'seek'
            : message === decodeFailure
              ? 'decode'
              : 'load'
        state.socket.emit(
          'select_video',
          { ...choice, revision: intent.revision, probeError },
          () => {},
        )
      }
      return { success: false, code: 'source_unavailable', error: message }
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
  return state.socket.timeout(23000).emitWithAck('select_video', {
    ...choice,
    partId,
    ...(duration && { duration }),
    ...(contentId && { contentId }),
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
    return {
      success: false,
      error: link.partId.startsWith('v-')
        ? versionFailure
        : '这个分集已不可用，请重新选片',
    } as const
  return commit(intent, {
    candidateId: candidate.candidateId,
    partId: link.partId,
    ...(candidate.probes && {
      probe: {
        options: candidate.probes,
        current: () =>
          !messageId ||
          useAppStore.getState().messages.some(m => m.id === messageId),
      },
    }),
  })
}
