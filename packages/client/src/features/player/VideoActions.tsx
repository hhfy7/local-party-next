import { useEffect, useState, type RefObject, type ReactNode } from 'react'
import {
  activeShareFor,
  MAX_TRANSFER_BYTES,
  canPlay,
  isMatched,
  type FollowState,
  type User,
} from '@local-party/shared'
import { useAppStore, type AppState } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button } from '@/components/ui/CinemaUI'
import { SubtitlePicker } from '@/features/subtitle/SubtitlePicker'
import { memberPlayback, playableCount } from '@/features/room/memberPlayback'
import { formatFileSize } from '@/utils/fileHelpers'
import { useScrollableText } from './useScrollableText'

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
  onChange: () => void
  onShare: (quick: User | null) => void
}

// A playable file does not mean the other person is following this instant.
// Keep personal timestamps and diagnostics in the member panel.
function viewingTogether(room: AppState) {
  const { currentUser, users, hostId, media } = room
  if (!currentUser || !media.source) return ''
  const ready = playableCount(room)
  if (ready === null) return '重连中'
  if (!hostId) return '等待房主回房'
  if (users.length > 2) return ready + ' 人可播放 · 共 ' + users.length + ' 人'
  const other = users.find(person => person.id !== currentUser.id)
  if (!other) return '可邀请朋友加入'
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
  const target = useAppStore(
    s =>
      s.connected &&
      s.users.find(
        peer =>
          peer.id !== s.hostId &&
          !peer.awaitingReceipt &&
          !isMatched(peer, s.media) &&
          !activeShareFor(s.messages, peer.clientId),
      ),
  )
  const pair = useAppStore(s => s.users.length === 2)
  const revision = useAppStore(s => s.media.revision)
  if (!target) return null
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
  // Remount if the person or film changes between pointer down and click.
  const key = JSON.stringify([
    revision,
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
  const allowSubtitles = host && online?.player !== 'youtube'
  const title = online?.title ?? file?.name
  const company = useAppStore(viewingTogether)
  const size = file && formatFileSize(file.size)
  const detail = online
    ? online.provider.name +
      ' · ' +
      (online.series
        ? '第 ' +
          (online.series.index + 1) +
          ' / ' +
          online.series.total +
          ' 集 · '
        : '') +
      online.part.label
    : size && '本地视频 · ' + size
  const titleRef = useScrollableText(title)
  const sourceRef = useScrollableText(detail)
  const companyRef = useScrollableText(company)
  return (
    <section aria-label="视频操作" className="media-tools">
      <div className="stage-filename">
        <h2 ref={titleRef} className="truncate" title={title}>
          {title}
        </h2>
        <p className="stage-detail text-muted text-xs">
          <span
            ref={sourceRef}
            className="stage-source"
            title={detail ?? undefined}
          >
            {online || !file ? (
              detail
            ) : (
              <>
                <span className="stage-kind">本地视频 · </span>
                {size}
              </>
            )}
          </span>
          {company && (
            <span
              ref={companyRef}
              className="stage-company"
              title={company}
              aria-live="polite"
            >
              <bdi>{company}</bdi>
            </span>
          )}
        </p>
        {!host &&
          playback &&
          online &&
          awaitingFrame &&
          playback.followState !== 'blocked' && <LoadingHelp />}
      </div>
      <div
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
              disabled={!online && !canShare}
            />
          )}
          {allowSubtitles && subtitleName && (
            <button
              className="media-tool remove-subtitle-tool"
              title="移除字幕"
              aria-label="移除字幕"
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
            <button className="media-tool replace-tool" onClick={onChange}>
              <ControlIcon name="replace" />
              换片
            </button>
          )}
          {host && canShare && file && (
            <ShareAction size={file.size} onShare={onShare} />
          )}
        </div>
      </div>
    </section>
  )
}
