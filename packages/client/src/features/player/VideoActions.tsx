import { useState } from 'react'
import { SourcePicker } from './SourcePicker'
import { useAppStore } from '@/stores/useAppStore'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { SubtitlePicker } from '@/features/subtitle/SubtitlePicker'

interface Props {
  isHost: boolean
  hasVideo: boolean
  canShare: boolean
  isP2PVideo: boolean
  subtitleName: string | null
  onRemoveSubtitle: () => void
  onUploadSubtitle: (file: File) => void
  fileObject: File | null
  showSaveFilePicker: (file: File) => void
  pickFile: () => void
}

export function VideoActions({
  isHost,
  hasVideo,
  canShare,
  isP2PVideo,
  subtitleName,
  onUploadSubtitle,
  onRemoveSubtitle,
  fileObject,
  showSaveFilePicker,
  pickFile,
}: Props) {
  const [changing, setChanging] = useState(false)
  const memberId = useAppStore(s => s.currentUser?.id)
  const online = useAppStore(s => s.media.source?.kind === 'online')
  const youtube = useAppStore(
    s =>
      s.media.source?.kind === 'online' && s.media.source.player === 'youtube',
  )
  if (!hasVideo || (online && !isHost)) return null
  return (
    <section aria-label="视频操作" className="media-tools">
      {isHost && !youtube && (
        <SubtitlePicker
          name={subtitleName}
          onSelect={onUploadSubtitle}
          disabled={!online && !canShare}
        />
      )}
      {isHost && subtitleName && (
        <button type="button" className="media-tool" onClick={onRemoveSubtitle}>
          移除字幕
        </button>
      )}
      {isP2PVideo && fileObject && (
        <button
          type="button"
          onClick={() => showSaveFilePicker(fileObject)}
          className="media-tool"
        >
          <ControlIcon name="download" />
          保存视频
        </button>
      )}
      <button
        type="button"
        onClick={isHost ? () => setChanging(true) : pickFile}
        title="更换视频"
        aria-label="更换视频"
        className="media-tool"
      >
        <ControlIcon name="replace" />
        换片
      </button>
      {isHost && changing && (
        <SourcePicker
          key={memberId}
          onPick={pickFile}
          onClose={() => setChanging(false)}
        />
      )}
    </section>
  )
}
