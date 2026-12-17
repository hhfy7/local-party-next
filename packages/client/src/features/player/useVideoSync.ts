import { observeLocalFile, type Publication } from './localMedia'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import type { PlaybackIdentity } from './videoIdentity'
import { PlaybackController } from './playback/PlaybackController'
import type { StreamStatus } from './playback/StreamRecovery'

export function useVideoSync(
  videoRef: RefObject<HTMLVideoElement | null>,
  publication: Publication,
  identity: PlaybackIdentity | null,
) {
  const socket = useAppStore(s => s.socket)
  const [follow, setFollow] = useState<{
    identity: PlaybackIdentity
    state: FollowState
    interrupted: boolean
  }>()
  const [stream, setStream] = useState<{
    key: string
    status: StreamStatus
  } | null>(null)
  const pausedSeries = useRef<number | undefined>(undefined)
  const current = useRef<PlaybackController | null>(null)

  useEffect(() => {
    if (identity?.kind === 'online') return
    return observeLocalFile(
      videoRef.current,
      identity?.file ?? null,
      publication,
    )
  }, [identity, videoRef, publication])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !identity || !socket) return
    const controller = new PlaybackController(
      video,
      identity,
      socket,
      state => {
        const interrupted = controller.interrupted
        setFollow(old =>
          old?.identity === identity &&
          old.state === state &&
          old.interrupted === interrupted
            ? old
            : { identity, state, interrupted },
        )
      },
      status => {
        if (identity.kind === 'online') setStream({ key: identity.key, status })
      },
    )
    current.current = controller
    const series = identity.kind === 'online' ? identity.seriesStart : undefined
    controller.start(series !== undefined && pausedSeries.current === series)
    return () => {
      pausedSeries.current = controller.temporarilyPaused ? series : undefined
      controller.dispose()
      current.current = null
    }
  }, [videoRef, identity, socket])

  const triggerResync = useCallback(() => current.current?.resync(), [])
  const retryStream = useCallback(() => current.current?.retryStream(), [])
  return {
    followState:
      follow?.identity === identity ? follow.state : ('unmatched' as const),
    interrupted: follow?.identity === identity && follow.interrupted,
    triggerResync,
    streamStatus:
      identity?.kind === 'online' && stream?.key === identity.key
        ? stream.status
        : null,
    retryStream,
  }
}
