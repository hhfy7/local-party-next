import { useEffect, useState, type RefObject, type ReactNode } from 'react'
import {
  activeShareFor,
  canPlay,
  isMatched,
  type FollowState,
} from '@local-party/shared'
import { joinedRoom } from './playback/recovery'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button } from '@/components/ui/CinemaUI'
import { SubtitlePicker } from '@/features/subtitle/SubtitlePicker'
import { formatFileSize } from '@/utils/fileHelpers'

interface Props {
  upNext?: ReactNode
  recovery?: ReactNode
  recovering?: boolean
  replaceRequired?: boolean
  playback?:
    | {
        videoRef: RefObject<HTMLVideoElement | null>
        followState: FollowState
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
  onShare: () => void
}

// Keep permission and sound controls reachable when a mobile browser draws
// its own video surface over the page.
function PlaybackAction({
  videoRef,
  followState,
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
  if (!muted || followState !== 'following') return null
  return (
    <button
      className="media-tool"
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
      <p role="status" className="text-attention text-xs">
        网页还没确认影片可播放。若手机已有画面，请尝试用 Chrome 打开房间链接。
      </p>
    )
  )
}

export function VideoActions({
  upNext,
  recovery,
  recovering,
  replaceRequired,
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
  const target = useAppStore(
    s =>
      s.connected &&
      s.users.some(
        peer =>
          peer.id !== s.hostId &&
          !isMatched(peer, s.media) &&
          !activeShareFor(s.messages, peer.clientId),
      ),
  )
  const joined = useAppStore(joinedRoom)
  const allowSubtitles = !recovering && host && online?.player !== 'youtube'
  const title = online?.title ?? file?.name
  return (
    <section aria-label="视频操作" className="media-tools">
      {recovery || (
        <div className="stage-filename">
          <h2 className="truncate" title={title}>
            {title}
          </h2>
          <p className="text-muted truncate text-xs">
            {online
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
              : file && '本地视频 · ' + formatFileSize(file.size)}
          </p>
          {!host &&
            playback &&
            online &&
            awaitingFrame &&
            playback.followState !== 'blocked' && <LoadingHelp />}
        </div>
      )}
      {playback && !host && <PlaybackAction {...playback} />}
      {allowSubtitles && (
        <SubtitlePicker
          name={subtitleName}
          onSelect={onSubtitle}
          disabled={!online && !canShare}
        />
      )}
      {allowSubtitles && subtitleName && (
        <button
          className="media-tool"
          title="移除字幕"
          aria-label="移除字幕"
          onClick={onRemoveSubtitle}
        >
          <ControlIcon name="close" />
        </button>
      )}
      {received && file && (
        <button className="media-tool" onClick={() => onSave(file)}>
          <ControlIcon name="download" />
          保存视频
        </button>
      )}
      {!recovering && host && canShare && target && (
        <Button
          className="share-tool"
          variant="primary"
          aria-label="分享影片给成员"
          onClick={onShare}
        >
          分享影片
        </Button>
      )}
      {host && upNext}
      {joined && host && replaceRequired ? (
        <Button variant="primary" onClick={onChange}>
          换片
        </Button>
      ) : (
        joined &&
        (host || (!online && !recovering)) && (
          <button className="media-tool replace-tool" onClick={onChange}>
            <ControlIcon name="replace" />
            换片
          </button>
        )
      )}
    </section>
  )
}
