import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from 'react'
import {
  MAX_TRANSFER_BYTES,
  canPlay,
  formatDuration,
  type FollowState,
  type OnlineVideo,
  type User,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { useShallow } from 'zustand/react/shallow'
import { shareEligibility } from '@/features/transfer/shareEligibility'
import { publicationIntent } from './localMedia'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button } from '@/components/ui/CinemaUI'
import { Dialog } from '@/components/ui/Dialog'
import { observeMotion, playFeedback } from '@/components/ui/motion'
import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { SubtitlePicker } from '@/features/subtitle/SubtitlePicker'
import { memberPlayback, playableCount } from '@/features/room/memberPlayback'
import { formatFileSize } from '@/utils/fileHelpers'
import './episode-caption.css'

interface Props {
  upNext?: ReactNode
  playback?:
    | {
        videoRef: RefObject<HTMLVideoElement | null>
        followState: FollowState
        triggerResync: () => void
      }
    | undefined
  file: File | null
  canShare: boolean
  received: boolean
  subtitleName: string | null
  onRemoveSubtitle: () => void
  onSubtitle: (file: File) => void
  onSave: (file: File) => void
  changeDisabled?: boolean
  onChange: () => void
  onPublishPreview?: (() => void) | undefined
  onShare: (quick: User | null) => void
}

// A playable file does not mean the other person is following this instant.
// Keep personal timestamps and diagnostics in the member panel.
function viewingTogether(room: AppState) {
  const { currentUser, users, hostId, media } = room
  if (!currentUser) return ''
  if (!media.source) return '仅本机预览'
  const ready = playableCount(room)
  if (ready === null) return '重连中'
  if (!hostId) return '等待房主回房'
  if (
    currentUser.id !== hostId &&
    memberPlayback(currentUser, room) === 'behind' &&
    currentUser.followDetail?.kind === 'behind'
  )
    return '约慢 ' + currentUser.followDetail.seconds + ' 秒 · 追赶中'
  if (users.length > 2) return ready + ' 人可播放 · 共 ' + users.length + ' 人'
  const other = users.find(person => person.id !== currentUser.id)
  if (!other) return ''
  const self = memberPlayback(currentUser, room)
  const peer = memberPlayback(other, room)
  if (currentUser.id !== hostId) {
    if (self === 'paused') return '仅自己暂停'
    if (self === 'blocked' || self === 'firstPlay') return '等待你点播放'
    if (self === 'failed') return '本机加载异常'
    if (self === 'unsupportedRate') return '本机倍速受限'
    if (self === 'loading') return '本机加载中'
    if (self === 'buffering') return '本机缓冲中'
    if (peer === 'unmatched') return '等待房主重新打开'
    if (peer === 'ended') return '已结束'
    if (peer === 'playing' && self === 'following') return '跟随房主'
    if (peer === 'roomPaused' || peer === 'selected') return '等待房主开播'
    return '等待房主'
  }
  const name = other.username
  if (
    self === 'selected' &&
    ready === 2 &&
    (peer === 'ready' || peer === 'waitingForHost' || peer === 'following')
  )
    return name + '已就绪，可以播放了。'
  switch (peer) {
    case 'joining':
      return name + ' · 正在进房'
    case 'firstPlay':
    case 'blocked':
      return '等' + name + '点播放'
    case 'unmatched':
      return '等' + name + '匹配影片'
    case 'failed':
      return name + ' · 加载异常'
    case 'unsupportedRate':
      return name + ' · 倍速受限'
    case 'loading':
      return name + ' · 加载中'
    case 'paused':
      return name + ' · 临时暂停'
    case 'behind':
      return name + ' · 追赶中'
    case 'following':
      if (self === 'playing') return '和' + name + '一起看'
      break
    case 'ready':
    case 'selected':
    case 'playing':
    case 'roomPaused':
    case 'waitingForHost':
    case 'ended':
      break
    case 'offline':
      return name + ' · 连接中断'
    case 'unknown':
    case 'choosing':
    case 'waitingForSelection':
    case 'buffering':
      // The panel draws attention to sustained buffering after 1.5 seconds.
      return name + '在房间'
  }
  return self === 'ended' ? '已结束' : name + '已就绪'
}

// Keep permission and sound controls reachable when a mobile browser draws
// its own video surface over the page.
function PlaybackAction({
  videoRef,
  followState,
  triggerResync,
}: NonNullable<Props['playback']>) {
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const sound = () => setMuted(video.muted && video.volume > 0)
    sound()
    video.addEventListener('volumechange', sound)
    return () => video.removeEventListener('volumechange', sound)
  }, [videoRef])
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  if (followState === 'blocked')
    return (
      <Button className="resume-tool" variant="primary" onClick={triggerResync}>
        {host ? '点一下继续播放' : '点击播放并追赶'}
      </Button>
    )
  if (!muted || followState !== 'following') return null
  return (
    <button
      className="media-tool sound-tool"
      onClick={() => {
        if (videoRef.current) videoRef.current.muted = false
      }}
    >
      <ControlIcon name="muted" />
      开启声音
    </button>
  )
}

function LoadingHelp() {
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 15000)
    return () => clearTimeout(timer)
  }, [])
  return (
    delayed && (
      <p role="status" className="loading-help text-attention text-xs">
        网页还没确认影片可播放。若手机已有画面，请尝试用 Chrome 打开房间链接。
      </p>
    )
  )
}

function ShareAction({
  size,
  onShare,
}: {
  size: number
  onShare: Props['onShare']
}) {
  const intent = useAppStore(useShallow(publicationIntent))
  const target = useAppStore(s =>
    s.users.find(peer => shareEligibility(peer, s) === 'eligible'),
  )
  const pair = useAppStore(s => s.users.length === 2)
  if (!intent || !target) return null
  if (size > MAX_TRANSFER_BYTES)
    return (
      <span className="share-limit text-muted text-xs">直传上限 8 GiB</span>
    )
  if (!pair)
    return (
      <Button
        className="share-tool"
        variant="primary"
        aria-label="分享影片给成员"
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          onShare(null)
        }}
      >
        分享影片
      </Button>
    )
  // A press must still refer to the same room, person and film at click.
  const key = JSON.stringify([
    intent,
    target.id,
    target.clientId,
    target.username,
  ])
  return (
    <Button
      key={key}
      className="share-tool quick-share"
      variant="primary"
      onClick={() => onShare(target)}
    >
      <span>
        分享给{target.username}{' '}
        <span className="whitespace-nowrap">· {formatFileSize(size)}</span>
      </span>
    </Button>
  )
}

function FilmInfo({
  online,
  file,
  children,
}: {
  online: OnlineVideo | null
  file: File | null
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const company = useAppStore(viewingTogether)
  const status = useRef<HTMLSpanElement>(null)
  const previous = useRef(company)
  useLayoutEffect(() => {
    if (previous.current === company) return
    previous.current = company
    return playFeedback(
      status.current,
      [
        { opacity: 0.32, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'none' },
      ],
      { id: 'viewing-together', duration: 255, easing: 'ease-out' },
    )
  }, [company])
  const title = online?.title ?? file?.name
  const size = file && formatFileSize(file.size)
  const series = online?.series
  const episode = series && `第 ${series.index + 1} / ${series.total} 集`
  // Multi-part uploads may use encoder filenames as their part names.
  // Keep the stable index on stage and the unabridged label in details.
  const part = online?.part.label
  const position = episode || (part !== 'P1' && part?.match(/^P\d+/)?.[0])
  const source = online
    ? [online.provider.name, position].filter(Boolean).join(' · ')
    : size
  const detail = online
    ? [
        online.provider.name,
        episode,
        part,
        online.part.durationSeconds > 0 &&
          formatDuration(online.part.durationSeconds),
      ]
        .filter(Boolean)
        .join(' · ')
    : size && '本地视频 · ' + size
  const close = () => setOpen(false)
  return (
    <>
      <div className="stage-filename">
        <div className="stage-info">
          <div className="stage-heading">
            <h2 className="truncate" title={title}>
              {title}
            </h2>
            <ControlIcon name="chevron" />
            <button
              type="button"
              aria-label="查看影片详情"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={event => {
                event.currentTarget.focus({ preventScroll: true })
                setOpen(true)
              }}
            />
          </div>
          <p className="stage-detail text-muted text-xs">
            <span className="stage-source" title={detail ?? undefined}>
              {!online && size && (
                <span className="stage-kind">本地视频 · </span>
              )}
              {source}
            </span>
            {company && (
              <span
                ref={status}
                className="stage-company"
                title={company}
                aria-live="polite"
              >
                <bdi>{company}</bdi>
              </span>
            )}
          </p>
        </div>
        {children}
      </div>
      <OverlayPresence>
        {open && (
          <Dialog sheet title="影片详情" onCancel={close}>
            <div className="space-y-2 [overflow-wrap:anywhere]">
              <p className="font-medium">{title}</p>
              <p className="text-muted text-sm">{detail}</p>
              {company && <p className="text-accent text-sm">{company}</p>}
            </div>
            <Button className="mt-5 w-full" onClick={close}>
              关闭
            </Button>
          </Dialog>
        )}
      </OverlayPresence>
    </>
  )
}

// Leave the live label and its hit target in place. The outgoing line is
// decorative only, with no second heading or stale text for screen readers.
function changeLine(line: HTMLElement, before: string, id: string) {
  if (!before || line.textContent === before) return
  const stop = playFeedback(
    line,
    [
      { opacity: 0, transform: 'translateY(6px)' },
      { opacity: 0.16, offset: 0.23 },
      { opacity: 1, transform: 'none' },
    ],
    { id, duration: 160, easing: 'ease-out' },
  )
  if (!stop) return

  const old = document.createElement('span')
  old.className = 'episode-out'
  old.setAttribute('aria-hidden', 'true')
  old.dataset.label = before
  old.style.font = getComputedStyle(line).font
  old.style.top = line.offsetTop + 'px'
  if (line.classList.contains('stage-source'))
    old.style.maxWidth = line.offsetWidth + 'px'
  function remove() {
    unobserve()
    old.remove()
  }
  const unobserve = observeMotion(remove)
  old.onanimationcancel = old.onanimationend = remove
  line.parentElement?.append(old)
  return () => {
    stop()
    remove()
  }
}

// Keep just two strings between episodes. The media controls and open
// details still reset with each revision, including during a handover.
function useEpisodeCaption(series: OnlineVideo['series']) {
  const tools = useRef<HTMLElement>(null)
  const previous = useRef<{
    start: number
    index: number
    title: string
    source: string
  } | null>(null)
  const start = series?.startRevision
  const index = series?.index
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = null
    if (start === undefined || index === undefined) return
    const title = tools.current?.querySelector<HTMLElement>('.stage-heading h2')
    const source = tools.current?.querySelector<HTMLElement>('.stage-source')
    if (!title || !source) return
    previous.current = {
      start,
      index,
      title: title.textContent,
      source: source.textContent,
    }
    if (last?.start !== start || last.index === index) return
    const stopTitle = changeLine(title, last.title, 'episode-title-in')
    const stopSource = changeLine(source, last.source, 'episode-source-in')
    return () => {
      stopTitle?.()
      stopSource?.()
    }
  }, [start, index])
  return tools
}

export function VideoActions({
  upNext,
  playback,
  file,
  canShare,
  received,
  subtitleName,
  onSubtitle,
  onRemoveSubtitle,
  onSave,
  onChange,
  changeDisabled,
  onPublishPreview,
  onShare,
}: Props) {
  const host = useAppStore(s => s.currentUser?.id === s.hostId)
  const online = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source : null,
  )
  const awaitingFrame = useAppStore(
    s =>
      s.connected &&
      s.media.playback?.state === 'playing' &&
      s.currentUser &&
      s.currentUser.playbackStatus !== 'failed' &&
      !canPlay(s.currentUser, s.media),
  )
  const authorized = useAppStore(s => !!publicationIntent(s))
  const allowSubtitles = host && online?.player !== 'youtube'
  const revision = useAppStore(s => s.media.revision)
  const tools = useEpisodeCaption(online?.series)
  return (
    <section ref={tools} aria-label="视频操作" className="media-tools">
      <FilmInfo key={revision} online={online} file={file}>
        {!host &&
          playback &&
          online &&
          awaitingFrame &&
          playback.followState !== 'blocked' && <LoadingHelp />}
      </FilmInfo>
      <div
        // A local publish acknowledgement also bumps the revision. Keep its
        // original change button mounted so the picker can return focus.
        key={online?.series ? 'controls-' + revision : undefined}
        className="media-tool-scroll"
        onFocus={event => {
          // Browsers may leave a partially visible button clipped when tabbing.
          const strip = event.currentTarget
          if (
            strip.scrollWidth > strip.clientWidth &&
            event.target.matches('.media-actions > button:focus-visible')
          )
            event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }}
      >
        <div className="media-actions">
          {playback && (!host || playback.followState === 'blocked') && (
            <PlaybackAction {...playback} />
          )}
          {host && upNext}
          {allowSubtitles && (
            <SubtitlePicker
              name={subtitleName}
              onSelect={onSubtitle}
              disabled={!authorized || (!online && !canShare)}
            />
          )}
          {allowSubtitles && subtitleName && (
            <button
              className="media-tool remove-subtitle-tool"
              title="移除字幕"
              aria-label="移除字幕"
              disabled={!authorized}
              onClick={onRemoveSubtitle}
            >
              <ControlIcon name="close" />
            </button>
          )}
          {received && file && (
            <button
              className="media-tool save-tool"
              onClick={() => onSave(file)}
            >
              <ControlIcon name="download" />
              保存视频
            </button>
          )}
          {(host || !online) && (
            <button
              className="media-tool replace-tool"
              disabled={changeDisabled || (host && !authorized)}
              onClick={onChange}
            >
              <ControlIcon name="replace" />
              换片
            </button>
          )}
          {host && onPublishPreview && (
            <Button
              className="share-tool"
              variant="primary"
              onClick={onPublishPreview}
            >
              选这部
            </Button>
          )}
          {host && canShare && file && (
            <ShareAction size={file.size} onShare={onShare} />
          )}
        </div>
      </div>
    </section>
  )
}
