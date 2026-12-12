import { activeShareFor, isMatched } from '@local-party/shared'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Button } from '@/components/ui/CinemaUI'
import { SubtitlePicker } from '@/features/subtitle/SubtitlePicker'
import { formatFileSize } from '@/utils/fileHelpers'

interface Props {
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

export function VideoActions({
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
  const allowSubtitles = host && online?.player !== 'youtube'
  const title = online?.title ?? file?.name
  return (
    <section aria-label="视频操作" className="media-tools">
      <div className="stage-filename">
        <h2 className="truncate" title={title}>
          {title}
        </h2>
        <p className="text-muted truncate text-xs">
          {online
            ? online.provider.name + ' · ' + online.part.label
            : file && '本地视频 · ' + formatFileSize(file.size)}
        </p>
      </div>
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
      {host && canShare && target && (
        <Button
          className="share-tool"
          variant="primary"
          aria-label="分享影片给成员"
          onClick={onShare}
        >
          分享影片
        </Button>
      )}
      {(host || !online) && (
        <button className="media-tool replace-tool" onClick={onChange}>
          <ControlIcon name="replace" />
          换片
        </button>
      )}
    </section>
  )
}
