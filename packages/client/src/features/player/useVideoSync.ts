import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { FileIdentity, FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { PlaybackController } from './playback/PlaybackController'

export function useVideoSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  videoUrl: string | null,
  identity: FileIdentity | null,
) {
  const socket = useAppStore(s => s.socket)
  const [followState, setFollowState] = useState<FollowState>('unmatched')
  const current = useRef<PlaybackController | null>(null)
  const previousUrl = useRef<string | null>(null)

  // An explicit replacement invalidates the old published movie immediately. A fresh
  // page must keep the room snapshot until the selected file can be identified.
  useEffect(() => {
    if (previousUrl.current === videoUrl) return
    if (
      previousUrl.current &&
      socket?.connected &&
      useAppStore.getState().currentUser?.id === socket.id
    )
      socket.emit('update_media', { file: null })
    previousUrl.current = videoUrl
  }, [videoUrl, socket])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoUrl || !identity || !socket) return
    const controller = new PlaybackController(
      video,
      identity,
      socket,
      setFollowState,
    )
    current.current = controller
    controller.start()
    return () => {
      controller.dispose()
      current.current = null
    }
  }, [videoRef, videoUrl, identity, socket])

  const triggerResync = useCallback(() => current.current?.resync(), [])
  return {
    followState: identity ? followState : ('unmatched' as const),
    triggerResync,
  }
}
