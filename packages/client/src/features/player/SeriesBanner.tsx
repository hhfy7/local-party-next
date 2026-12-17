import {
  useCallback,
  useEffectEvent,
  useEffect,
  useState,
  useRef,
  type RefObject,
} from 'react'
import type { SeriesPosition, FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'

import { occupied, useSeriesWindow } from './useSeriesWindow'
import { SeriesDecision, type Decision } from './SeriesDecision'
import './series.css'

interface Props {
  mediaRef: RefObject<HTMLVideoElement | null>
  series: SeriesPosition
  revision: number
  host: boolean
  visible: boolean
  ready: boolean
  followState: FollowState
  fullscreen: boolean
  resume: () => void
}

export function SeriesBanner({
  mediaRef,
  series,
  revision,
  host,
  visible,
  ready,
  followState,
  fullscreen,
  resume,
}: Props) {
  const ended = useAppStore(s => s.media.playback?.state === 'ended')
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const [error, setError] = useState('')
  const [failedIndex, setFailedIndex] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [deferred, setDeferred] = useState(ended)
  const pending = useRef(false)
  const { index, total, nextTitle } = series
  const { seconds, paused, waiting, unavailable } = useSeriesWindow(
    mediaRef,
    host,
    !!nextTitle,
  )
  const roomWaiting = useAppStore(s => s.media.playback?.state === 'waiting')
  const buffering = waiting || followState === 'waiting' || roomWaiting
  const available =
    host &&
    connected &&
    ready &&
    !unavailable &&
    (followState === 'following' || followState === 'waiting')
  const allowed = available && !buffering

  const [decision, setDecision] = useState<Decision | null>(null)
  // A brief decoder stall can arrive just after opening the confirmation.
  // Keep the cancel target mounted, but never accept a click to switch while stalled.
  const early = available && !!seconds && !ended && !busy
  const back = available && !!series.canReturn && !ended && !busy
  const valid = decision === 'early' ? early : back
  const earlyButton = useRef<HTMLButtonElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const dismiss = useCallback(() => {
    setDecision(null)
    const entry = decision === 'early' ? earlyButton : backButton
    requestAnimationFrame(() => entry.current?.focus({ preventScroll: true }))
  }, [decision])
  // Once the window closes, a later seek must not reopen the old confirmation.
  if (decision && !valid) setDecision(null)

  async function command(action: 'advance' | 'stop' | 'skip') {
    const { socket, media, currentUser, hostId } = useAppStore.getState()
    if (
      !allowed ||
      occupied() ||
      !socket?.connected ||
      socket.id !== currentUser?.id ||
      socket.id !== hostId ||
      media.revision !== revision ||
      !media.playback ||
      !nextTitle
    )
      return
    if (action !== 'stop') {
      if (pending.current || media.playback.state !== 'ended') return
      pending.current = true
      setBusy(true)
      setDeferred(false)
    }
    setError('')
    try {
      const result = await socket.timeout(23000).emitWithAck('series_control', {
        action,
        revision,
        sequence: media.playback.sequence,
      })
      if (!result.success) {
        setError(result.error)
        setFailedIndex(result.failedIndex)
      }
    } catch {
      setError('请检查房间连接')
      setFailedIndex(undefined)
    } finally {
      if (action !== 'stop') {
        pending.current = false
        setBusy(false)
      }
    }
  }

  // Only a new end in this mounted player can advance without another click.
  // On remount (e.g. after recovery), show the explicit continue action.
  const previousEnded = useRef(ended)
  const advance = useEffectEvent(() => {
    if (!host || !nextTitle) return
    if (!allowed || occupied()) setDeferred(true)
    else void command('advance')
  })
  useEffect(() => {
    if (ended && !previousEnded.current) advance()
    previousEnded.current = ended
  }, [ended])

  if (followState === 'paused' || followState === 'offline') return null
  if (followState === 'blocked') {
    return (
      <div className="series-banner" role="status">
        <span>{host ? '等待你继续播放' : '等待播放授权'}</span>
        {fullscreen && (
          <button onClick={resume}>
            {host ? '点一下继续播放' : '点击播放并追赶'}
          </button>
        )}
      </div>
    )
  }
  if (!nextTitle && index < total - 1) return null
  if (!connected || unavailable) return null
  if (decision && valid)
    return (
      <SeriesDecision
        action={decision}
        buffering={buffering}
        series={series}
        revision={revision}
        mediaRef={mediaRef}
        dismiss={dismiss}
      />
    )
  const countdown = !!seconds && ready && !ended
  if (!visible && !countdown && !ended && ready && !buffering) return null
  const number = '第 ' + (index + 1) + ' / ' + total + ' 集'
  const failed = ended && !!error
  function status() {
    if (failed) {
      const target =
        failedIndex === undefined ? '' : '第 ' + (failedIndex + 1) + ' 集 · '
      return '下一集加载失败 · ' + target + error
    }
    if (ended && !nextTitle) return '最后一集已播完'
    if (ended && deferred) return '已暂停连播'
    if (ended)
      return host ? '正在加载下一集 · ' + nextTitle : '等待房主切换下一集…'
    if (!ready) return '正在加载第 ' + (index + 1) + ' 集…'
    if (buffering) return number + ' · 正在缓冲…'
    return number + (nextTitle ? ' · 接下来 ' + nextTitle : ' · 最后一集')
  }
  const message = status()
  return (
    <div className="series-banner" data-error={failed}>
      {countdown ? (
        <span className="series-count" title={nextTitle}>
          {buffering
            ? '缓冲 · 剩 ' + seconds + ' 秒'
            : paused
              ? '暂停 · 剩 ' + seconds + ' 秒'
              : seconds + ' 秒后播第 ' + (index + 2) + ' 集'}
          <small>
            {paused || buffering ? '第 ' + (index + 2) + ' 集 · ' : ''}
            {nextTitle}
          </small>
        </span>
      ) : (
        <span role="status" title={message}>
          {message}
        </span>
      )}
      {early && !buffering && (
        <button ref={earlyButton} onClick={() => setDecision('early')}>
          进入下一集
        </button>
      )}
      {back && !buffering && (
        <button ref={backButton} onClick={() => setDecision('back')}>
          回看上集
        </button>
      )}
      {allowed && nextTitle && (
        <>
          {ended && (error || deferred) && !busy && (
            <button onClick={() => command('advance')}>
              {error ? '重试' : '继续连播'}
            </button>
          )}
          {failed &&
            !busy &&
            failedIndex !== undefined &&
            failedIndex + 1 < total && (
              <button onClick={() => command('skip')}>跳过</button>
            )}
          <button onClick={() => command('stop')}>停止连播</button>
        </>
      )}
    </div>
  )
}
