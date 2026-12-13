import {
  useEffectEvent,
  useEffect,
  useState,
  useRef,
  type RefObject,
} from 'react'
import type { SeriesPosition, FollowState } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'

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
  const [deferred, setDeferred] = useState(false)
  const pending = useRef(false)
  const { index, total, nextTitle } = series
  const [nearEnd, setNearEnd] = useState(false)

  // Give touch users a chance to stop the run without pausing the film.
  useEffect(() => {
    const video = mediaRef.current
    if (!video || !nextTitle) return
    const update = () =>
      setNearEnd(video.duration - video.currentTime <= 5 * video.playbackRate)
    video.addEventListener('timeupdate', update)
    return () => video.removeEventListener('timeupdate', update)
  }, [mediaRef, nextTitle])

  async function command(action: 'advance' | 'stop' | 'skip') {
    const { socket, media, currentUser, hostId } = useAppStore.getState()
    if (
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

  const advance = useEffectEvent(() => command('advance'))
  useEffect(() => {
    if (!ended || !host || !nextTitle || !connected) return
    // Preserve other selections and authorization dialogs. Playback controls
    // belong to the current run and should not interrupt an episode change.
    const timer = setTimeout(() => {
      if (
        document.hidden ||
        document.querySelector(
          '[data-source-picker],dialog[open],:popover-open:not(.rate-popup)',
        )
      ) {
        setError('')
        setDeferred(true)
        return
      }
      void advance()
    }, 0)
    return () => clearTimeout(timer)
  }, [ended, host, nextTitle, connected, revision])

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
  const buffering = followState === 'waiting'
  if (!visible && !nearEnd && !ended && ready && !buffering) return null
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
      <span role="status" title={message}>
        {message}
      </span>
      {host && nextTitle && (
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
