import {
  observeLocalFile,
  type Publication,
  type PublishFile,
} from './localMedia'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { handoverSession, type PlaybackIdentity } from './videoIdentity'
import { PlaybackController } from './playback/PlaybackController'
import type { StreamStatus } from './playback/StreamRecovery'

export function useVideoSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  publication: Publication,
  identity: PlaybackIdentity | null,
  publish: PublishFile,
) {
  const socket = useAppStore(s => s.socket)
  const [followState, setFollowState] = useState<FollowState>('unmatched')
  const [stream, setStream] = useState<{
    key: string
    status: StreamStatus
  } | null>(null)
  const mutedSession = useRef<string | null>(null)
  const pausedSeries = useRef<number | undefined>(undefined)
  const current = useRef<PlaybackController | null>(null)

  useEffect(() => {
    if (identity?.kind === 'online') return
    return observeLocalFile(
      videoRef.current,
      identity?.file ?? null,
      publication,
      publish,
    )
  }, [identity, videoRef, publication, publish])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !identity || !socket) return
    const { hostId } = useAppStore.getState()
    if (identity.kind === 'online' && mutedSession.current === identity.key)
      video.muted = true
    const controller = new PlaybackController(
      video,
      identity,
      socket,
      setFollowState,
      status => {
        if (identity.kind === 'online') setStream({ key: identity.key, status })
      },
    )
    current.current = controller
    const series = identity.kind === 'online' ? identity.seriesStart : undefined
    controller.start(series !== undefined && pausedSeries.current === series)
    return () => {
      pausedSeries.current = controller.temporarilyPaused ? series : undefined
      mutedSession.current =
        identity.kind === 'online' && (video.muted || video.volume === 0)
          ? handoverSession(hostId, identity.key, useAppStore.getState())
          : null
      controller.dispose()
      current.current = null
    }
  }, [videoRef, identity, socket])

  const triggerResync = useCallback(() => current.current?.resync(), [])
  const retryStream = useCallback(() => current.current?.retryStream(), [])
  return {
    followState: identity ? followState : ('unmatched' as const),
    triggerResync,
    streamStatus:
      identity?.kind === 'online' && stream?.key === identity.key
        ? stream.status
        : null,
    retryStream,
  }
}
