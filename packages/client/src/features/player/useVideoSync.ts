import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { MediaSource, FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { PlaybackController } from './playback/PlaybackController'
import type { StreamStatus } from './playback/StreamRecovery'

export function useVideoSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  localUrl: string | null,
  identity: MediaSource | null,
) {
  const socket = useAppStore(s => s.socket)
  const [followState, setFollowState] = useState<FollowState>('unmatched')
  const [stream, setStream] = useState<{
    source: MediaSource
    status: StreamStatus
  } | null>(null)
  const current = useRef<PlaybackController | null>(null)
  const previousUrl = useRef<string | null>(null)

  // Only an explicit local replacement withdraws published media. Switching
  // to online retires the Blob, and refreshing a stream never touches it.
  useEffect(() => {
    if (previousUrl.current === localUrl) return
    const { media, currentUser, hostId } = useAppStore.getState()
    const online = media.source?.kind === 'online'
    const replacing = online
      ? localUrl && hostId === socket?.id
      : previousUrl.current
    if (replacing && socket?.connected && currentUser?.id === socket.id)
      socket.emit('update_media', { file: null, revision: media.revision })
    previousUrl.current = localUrl
  }, [localUrl, socket])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !identity || !socket) return
    const controller = new PlaybackController(
      video,
      identity,
      socket,
      setFollowState,
      status => setStream({ source: identity, status }),
    )
    current.current = controller
    controller.start()
    return () => {
      controller.dispose()
      current.current = null
    }
  }, [videoRef, identity, socket])

  const triggerResync = useCallback(() => current.current?.resync(), [])
  const retryStream = useCallback(() => current.current?.retryStream(), [])
  return {
    followState: identity ? followState : ('unmatched' as const),
    triggerResync,
    streamStatus: stream?.source === identity ? stream.status : null,
    retryStream,
  }
}
