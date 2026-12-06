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
    <section className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-4 text-center shadow-sm md:rounded-[2rem] md:p-10">
      <h2 className="text-lg font-bold tracking-tight text-gray-900 md:text-3xl">
        {requiredVideo
          ? '选择房主的视频'
          : cachedFileHandle
            ? '继续观看'
            : '选择本地视频'}
      </h2>
      <p className="mt-1 text-sm break-words text-gray-600 md:mt-3">
        {requiredVideo ||
          (cachedFileHandle
            ? cachedFileHandle.name
            : '双方都有文件时，可以直接同步播放。')}
      </p>
      {requiredVideo && (
        <p className="mt-2 text-sm text-gray-700">
          请选择同一个视频文件，或等待房主分享。
        </p>
      )}
      {isReading && (
        <p role="status" className="mt-2 text-sm text-gray-700">
          正在读取视频…
        </p>
      )}
      <div className="mt-3 flex flex-wrap justify-center gap-2 md:mt-6">
        <button
          onClick={cachedFileHandle ? onRestore : onPick}
          className="min-h-11 rounded-xl bg-gray-900 px-5 py-2 text-sm font-semibold text-white hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-indigo-500 md:px-8 md:py-3"
        >
          {cachedFileHandle ? '继续播放' : '选择视频文件'}
        </button>
        {cachedFileHandle && (
          <button
            onClick={onPick}
            className="min-h-11 rounded-xl border border-gray-300 px-5 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            更换视频
          </button>
        )}
      </div>
    </section>
  )
}
