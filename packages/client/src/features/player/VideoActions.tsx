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
  if (!hasVideo) return null
  return (
    <section aria-label="视频操作" className="media-tools">
      {isHost && (
        <SubtitlePicker
          name={subtitleName}
          onSelect={onUploadSubtitle}
          disabled={!canShare}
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
        onClick={pickFile}
        title="更换视频"
        aria-label="更换视频"
        className="media-tool"
      >
        <ControlIcon name="replace" />
        换片
      </button>
    </section>
  )
}
