import {
  useEffectEvent,
  useEffect,
  useState,
  useRef,
  type RefObject,
} from 'react'
import type { SeriesPosition, FollowState } from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'

interface Props {
  mediaRef: RefObject<HTMLVideoElement | null>
  series: SeriesPosition
  revision: number
  host: boolean
  visible: boolean
  ready: boolean
  followState: FollowState
  waiting: string | null
}

// A seek to the end can report ended first in a heartbeat/restore, then in
// the native ended event. Never delay a lone snapshot. If the server rejected
// the first sequence as stale, only its immediate confirmation may replace it.
function confirmedEnd(initial: AppState) {
  const before = initial.media.playback
  if (before?.kind !== 'heartbeat' && before?.kind !== 'restore') return
  const room = useAppStore.getState()
  const { playback, source } = room.media
  if (
    room.instanceId === initial.instanceId &&
    room.connected &&
    room.socket === initial.socket &&
    room.socket?.connected &&
    room.socket.id === initial.hostId &&
    room.hostId === initial.hostId &&
    room.currentUser?.id === initial.hostId &&
    room.media.revision === initial.media.revision &&
    source?.kind === 'online' &&
    source.series?.nextTitle &&
    playback?.kind === 'ended' &&
    playback.state === 'ended' &&
    playback.sequence === before.sequence + 1 &&
    playback.timestamp === before.timestamp
  )
    return playback.sequence
  return undefined
}

export function SeriesBanner({
  mediaRef,
  series,
  revision,
  host,
  visible,
  ready,
  followState,
  waiting,
}: Props) {
  const ended = useAppStore(s => s.media.playback?.state === 'ended')
  const connected = useAppStore(
    s => s.connected && s.currentUser?.id === s.socket?.id,
  )
  const [error, setError] = useState('')
  const [failedIndex, setFailedIndex] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [deferred, setDeferred] = useState(false)
  const pending = useRef<symbol | null>(null)
  const automatic = useRef(false)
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

  function deferAutomatic() {
    if (
      !document.hidden &&
      !document.querySelector(
        '[data-source-picker],dialog[open],:popover-open:not(.rate-popup)',
      )
    )
      return false
    setError('')
    setDeferred(true)
    return true
  }

  async function command(action: 'advance' | 'stop' | 'skip', fromEnd = false) {
    const initial = useAppStore.getState()
    const { socket, media, currentUser, hostId } = initial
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
      setDeferred(false)
    }
    // Stop supersedes an in-flight advance, including a manual retry.
    const ticket = Symbol()
    pending.current = ticket
    setBusy(true)
    if (!fromEnd) automatic.current = false
    setError('')
    const current = () => {
      const room = useAppStore.getState()
      return (
        pending.current === ticket &&
        room.connected &&
        room.socket === socket &&
        room.requestId === initial.requestId &&
        room.hostId === hostId &&
        room.media.revision === revision &&
        (!fromEnd || automatic.current)
      )
    }
    try {
      const send = (sequence: number) =>
        socket
          .timeout(23000)
          .emitWithAck('series_control', { action, revision, sequence })
      let result = await send(media.playback.sequence)
      if (
        !result.success &&
        result.code === 'invalid_media' &&
        fromEnd &&
        current()
      ) {
        const sequence = confirmedEnd(initial)
        if (sequence !== undefined) {
          if (deferAutomatic()) return
          result = await send(sequence)
        }
      }
      if (!result.success && current()) {
        setError(result.error)
        setFailedIndex(result.failedIndex)
      }
    } catch {
      if (!current()) return
      setError('请检查房间连接')
      setFailedIndex(undefined)
    } finally {
      if (pending.current === ticket) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  const advance = useEffectEvent(() => {
    if (!deferAutomatic()) void command('advance', true)
  })
  useEffect(() => {
    if (!ended || !host || !nextTitle || !connected) return
    // Preserve other selections and authorization dialogs. Playback controls
    // belong to the current run and should not interrupt an episode change.
    automatic.current = true
    const timer = setTimeout(() => {
      if (automatic.current) advance()
    }, 0)
    return () => {
      automatic.current = false
      pending.current = null
      setBusy(false)
      setError('')
      setDeferred(false)
      clearTimeout(timer)
    }
  }, [ended, host, nextTitle, connected, revision])

  if (
    followState === 'paused' ||
    followState === 'offline' ||
    followState === 'blocked' ||
    (followState === 'waiting' && !waiting)
  )
    return null
  if (!nextTitle && index < total - 1) {
    return (
      waiting && (
        <span role="status" className="playback-notice">
          {waiting}
        </span>
      )
    )
  }
  const ordinary = !nearEnd && !ended && ready && !waiting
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
    if (waiting) return waiting + ' · ' + number
    if (!ready) return '正在加载第 ' + (index + 1) + ' 集…'
    if (nearEnd && nextTitle) return '接下来 · ' + nextTitle
    return nextTitle ? number : number + ' · 最后一集'
  }
  const message = status()
  return (
    <div
      className="playback-notice series-banner"
      data-continuing={series.startRevision !== revision}
      data-error={failed}
      data-ordinary={ordinary}
      data-quiet={!visible && ordinary}
    >
      <span
        role="status"
        title={message}
        data-next={nearEnd && !!nextTitle && !ended && !waiting && ready}
      >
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
