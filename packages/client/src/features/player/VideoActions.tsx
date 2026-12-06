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
  onShare: () => void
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
  onShare,
}: Props) {
  if (!hasVideo) return null
  const action =
    'min-h-11 w-full rounded-xl border border-line bg-panel px-3 text-sm font-semibold text-body transition-colors hover:bg-accent-soft hover:text-accent disabled:text-disabled'
  return (
    <section
      aria-label="视频操作"
      className="border-line bg-panel flex shrink-0 flex-col gap-2 border-t p-4"
    >
      {isHost && (
        <SubtitlePicker
          name={subtitleName}
          onSelect={onUploadSubtitle}
          disabled={!canShare}
        />
      )}
      {isHost && subtitleName && (
        <button type="button" className={action} onClick={onRemoveSubtitle}>
          移除字幕
        </button>
      )}
      {isHost && (
        <button
          type="button"
          disabled={!canShare}
          onClick={onShare}
          className={action + ' md:hidden'}
        >
          分享视频给成员
        </button>
      )}
      <div className="flex flex-col gap-2 md:flex-row">
        {isP2PVideo && fileObject && (
          <button
            type="button"
            onClick={() => showSaveFilePicker(fileObject)}
            className={action}
          >
            保存视频
          </button>
        )}
        <button type="button" onClick={pickFile} className={action}>
          更换视频
        </button>
      </div>
    </section>
  )
}
