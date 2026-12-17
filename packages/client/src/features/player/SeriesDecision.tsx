import { useEffect, useRef, useState, type RefObject } from 'react'
import { seriesCountdown, type SeriesPosition } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { publicationIntent, canPublish } from './localMedia'
import { occupied } from './useSeriesWindow'

let requestId = 0

// PlaybackController coalesces native pause/seek and may already have a
// heartbeat in flight. Wait for the actual paused frame to be acknowledged.
function waitForPause(video: HTMLVideoElement, signal: AbortSignal) {
  const before = useAppStore.getState().media.playback
  const playing = !video.paused
  video.pause()
  return new Promise<boolean>(resolve => {
    const finish = (ok: boolean) => {
      clearTimeout(timeout)
      unsubscribe()
      signal.removeEventListener('abort', cancel)
      resolve(ok)
    }
    const cancel = () => finish(false)
    const check = () => {
      const { playback } = useAppStore.getState().media
      if (
        !playback ||
        playback.revision !== before?.revision ||
        playback.state === 'ended'
      )
        return cancel()
      if (
        playback.state === 'paused' &&
        (!playing || playback.sequence > before.sequence) &&
        Math.abs(playback.timestamp - video.currentTime) < 0.1 &&
        playback.rate === video.playbackRate
      )
        finish(true)
    }
    const timeout = setTimeout(cancel, 5000)
    const unsubscribe = useAppStore.subscribe(check)
    signal.addEventListener('abort', cancel)
    check()
  })
}

export type Decision = 'early' | 'back'
interface Props {
  action: Decision
  buffering: boolean
  series: SeriesPosition
  revision: number
  mediaRef: RefObject<HTMLVideoElement | null>
  dismiss: () => void
}

export function SeriesDecision({
  action,
  buffering,
  series,
  revision,
  mediaRef,
  dismiss,
}: Props) {
  const cancel = useRef<HTMLButtonElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const early = action === 'early'
  const target = series.index + (early ? 1 : -1)
  useEffect(() => {
    cancel.current?.focus({ preventScroll: true })
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || occupied()) return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      pending.current?.abort()
    }
  }, [dismiss])

  async function confirm() {
    const state = useAppStore.getState()
    const intent = publicationIntent(state)
    const video = mediaRef.current
    const { socket } = state
    const valid = () =>
      video &&
      !video.ended &&
      !video.error &&
      !video.seeking &&
      !occupied() &&
      canPublish(intent, useAppStore.getState()) &&
      (!early ||
        seriesCountdown(video.duration, video.currentTime, video.playbackRate) >
          0)
    if (
      buffering ||
      !socket ||
      !intent ||
      !video ||
      intent.revision !== revision ||
      pending.current ||
      !valid()
    )
      return
    const resume = !video.paused
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError('')
    try {
      const paused = await waitForPause(video, controller.signal)
      const { playback } = useAppStore.getState().media
      if (controller.signal.aborted) return
      if (
        !paused ||
        !valid() ||
        !video.paused ||
        playback?.state !== 'paused'
      ) {
        setError('播放位置已变化，请重新确认')
        return
      }
      const command = {
        revision,
        sequence: playback.sequence,
        requestId: ++requestId,
      }
      controller.signal.addEventListener('abort', () => {
        if (canPublish(intent, useAppStore.getState()))
          socket.emit(
            'series_control',
            { ...command, action: 'cancel' },
            () => {},
          )
      })
      const result = await socket
        .timeout(23000)
        .emitWithAck(
          'series_control',
          early
            ? { ...command, action: 'early', target, resume }
            : { ...command, action: 'back', target },
        )
      if (!result.success && !controller.signal.aborted) setError(result.error)
    } catch {
      controller.abort()
      setError('请检查房间连接')
    } finally {
      pending.current = null
      setLoading(false)
    }
  }

  return (
    <div
      className="series-banner series-decision"
      role="group"
      aria-label={early ? '提前换集' : '回看上集'}
      data-error={!!error}
    >
      <span className="series-count" role="status">
        {error ||
          (loading
            ? '正在加载第 ' + (target + 1) + ' 集…'
            : early
              ? '全房会错过本集余下画面'
              : '全房回到上集离开处暂停')}
        {!loading && (
          <small>
            {error
              ? '保留原片 · 可重试或取消'
              : (buffering ? '缓冲中 · ' : '') +
                '第 ' +
                (target + 1) +
                ' 集' +
                (early ? ' · ' + series.nextTitle : '')}
          </small>
        )}
      </span>
      <button ref={cancel} onClick={dismiss}>
        {loading ? '取消加载' : '取消'}
      </button>
      {!loading && (
        <button disabled={buffering} onClick={confirm}>
          {early ? '确认换集' : '确认回看'}
        </button>
      )}
    </div>
  )
}
