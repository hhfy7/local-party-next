import { Button } from '@/components/ui/CinemaUI'

interface VideoEmptyStateProps {
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onPick: () => void
  requiredVideo?: string
  isReading: boolean
}

export function VideoEmptyState({
  cachedFileHandle,
  onRestore,
  onPick,
  requiredVideo,
  isReading,
}: VideoEmptyStateProps) {
  return (
    <section className="empty-cinema w-full max-w-lg p-4 text-center md:p-10">
      <div className="empty-stage-icon" aria-hidden="true">
        <svg viewBox="0 0 48 48" fill="none">
          <rect
            x="5"
            y="8"
            width="38"
            height="30"
            rx="5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path d="m20 17 12 7-12 7z" fill="currentColor" />
          <path
            d="M17 42h14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <h2 className="text-body text-lg font-bold tracking-tight md:text-3xl">
        {requiredVideo
          ? '选择房主的视频'
          : cachedFileHandle
            ? '继续观看'
            : '选择本地视频'}
      </h2>
      <p className="text-muted mt-1 text-sm break-words md:mt-3">
        {requiredVideo ||
          (cachedFileHandle
            ? cachedFileHandle.name
            : '选取一部影片。如果朋友已有相同文件，只需打开即可一起观看。')}
      </p>
      {requiredVideo && (
        <p className="text-body mt-2 text-sm">
          请选择同一个视频文件，或等待房主分享。
        </p>
      )}
      {isReading && (
        <p role="status" className="text-body mt-2 text-sm">
          正在读取视频…
        </p>
      )}
      <div className="mt-3 flex flex-wrap justify-center gap-2 md:mt-6">
        <Button
          variant="primary"
          onClick={cachedFileHandle ? onRestore : onPick}
        >
          {cachedFileHandle ? '继续播放' : '选择视频文件'}
        </Button>
        {cachedFileHandle && (
          <button
            onClick={onPick}
            className="border-line text-body hover:bg-page min-h-11 rounded-xl border px-5 py-2 text-sm font-semibold"
          >
            更换视频
          </button>
        )}
      </div>
    </section>
  )
}
