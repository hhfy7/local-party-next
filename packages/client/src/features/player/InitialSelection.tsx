import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react'
import { formatDuration } from '@local-party/shared'
import {
  isExternalSite,
  isVersionedSite,
  pickerLink,
  versionFailure,
} from '@local-party/shared/videoLinks'
import { Button } from '@/components/ui/CinemaUI'
import { prepareCoverTransition } from '@/features/chat/coverTransition'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { canPublish, publicationIntent } from './localMedia'
import { identifyVideo, OnlineSelection } from './onlineSelection'
import type { useFileHandler } from './useFileHandler'
import { VideoCaption, VideoCover } from './VideoCover'

// A successful creation authorizes just this selection. Never put the file or
// the unconfirmed link into browser history, storage or a room message.
export function InitialSelection({
  start,
  openFile,
  chooseAgain,
}: {
  start: NonNullable<AppState['quickStart']>
  openFile: ReturnType<typeof useFileHandler>['openQueuedFile']
  chooseAgain: () => void
}) {
  const { selectVideo } = useContext(OnlineSelection)
  const { candidate, requestId, revision } = start
  const panel = useRef<HTMLElement>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(requestId)
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const request = useAppStore(s => s.requestId)
  const interrupted = !connected || request !== attempt
  const open = useEffectEvent(openFile)
  useEffect(() => {
    if (interrupted || error) return
    let active = true
    const timer = setTimeout(async () => {
      const state = useAppStore.getState()
      const { socket } = state
      const intent = publicationIntent(state)
      const current = () =>
        active &&
        useAppStore.getState().quickStart === start &&
        canPublish(intent, useAppStore.getState())
      if (
        !intent ||
        !socket ||
        intent.requestId !== attempt ||
        intent.revision !== revision ||
        state.media.source ||
        !current()
      ) {
        setError('房间已变化，请重新选片')
        return
      }
      if (candidate.kind === 'file') {
        void open(candidate.file, undefined, intent)
        useAppStore.setState({ quickStart: null })
        return
      }
      const link = pickerLink(candidate.url)
      if (!link.success) return setError(link.error)
      let release: (() => void) | undefined
      try {
        let result = await identifyVideo(socket, link)
        if (!current()) return
        // Prefer the version shown on the home card if the catalogue changed.
        if (
          'videoId' in link &&
          isVersionedSite(link.provider.id) &&
          candidate.summary?.videoId === link.videoId &&
          (!result.success ||
            result.candidate.selectedPartId !== candidate.summary.part.id)
        ) {
          result = await identifyVideo(socket, {
            ...link,
            partId: candidate.summary.part.id,
          })
        }
        if (!current()) return
        if (!result.success) return setError(result.error)
        const { candidateId, selectedPartId, collection, provider, videoId } =
          result.candidate
        if (
          isExternalSite(provider.id) &&
          candidate.summary &&
          candidate.summary.part.id !== selectedPartId
        )
          return setError(versionFailure)
        if (
          provider.id === link.provider.id &&
          candidate.summary?.videoId === videoId &&
          candidate.summary.part.id === selectedPartId
        ) {
          release = prepareCoverTransition(panel.current, {
            provider,
            videoId,
            partId: selectedPartId,
          })
        }
        const selected = await selectVideo(intent, {
          candidateId,
          partId: selectedPartId,
          ...(collection && { episodeIndex: collection.index }),
          ...(result.candidate.probes && {
            probe: { options: result.candidate.probes, current },
          }),
        })
        // The authoritative media update closes this panel on success.
        if (current() && !selected.success) setError(selected.error)
      } catch {
        if (current()) setError('加载超时，请重试')
      } finally {
        release?.()
      }
    }, 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [attempt, candidate, error, interrupted, revision, start, selectVideo])
  const parsed = candidate.kind === 'online' && pickerLink(candidate.url)
  const external =
    !!parsed && parsed.success && isExternalSite(parsed.provider.id)
  const message = !connected
    ? '连接已中断，恢复连接后可重试。'
    : interrupted
      ? '连接已恢复，请重试。'
      : error
  return (
    <section ref={panel} className="source-picker" aria-label="首页选片">
      <div role={message ? 'alert' : 'status'}>
        <h2 className="font-semibold">{message || '正在加载影片…'}</h2>
      </div>
      {candidate.kind === 'online' && candidate.summary ? (
        <div className="source-summary mt-3">
          <VideoCover src={candidate.summary.coverUrl} hideMissing={external} />
          <VideoCaption
            title={candidate.summary.title}
            detail={
              parsed && parsed.success && external
                ? [
                    parsed.provider.name,
                    candidate.summary.part.durationSeconds > 0 &&
                      formatDuration(candidate.summary.part.durationSeconds),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : candidate.summary.multiPart
                  ? candidate.summary.part.label
                  : candidate.url
            }
          />
        </div>
      ) : (
        <p className="text-muted mt-2 text-sm break-all">
          {candidate.kind === 'file' ? candidate.file.name : candidate.url}
        </p>
      )}
      {message && (
        <div className="mt-3 flex gap-2">
          <Button
            variant="primary"
            disabled={!connected || !request}
            onClick={() => {
              if (request) setAttempt(request)
              setError('')
            }}
          >
            重试
          </Button>
          <Button
            onClick={() => {
              useAppStore.setState({ quickStart: null })
              chooseAgain()
            }}
          >
            重新选片
          </Button>
        </div>
      )}
    </section>
  )
}
