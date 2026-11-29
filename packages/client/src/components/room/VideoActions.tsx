import { SubtitlePicker } from './SubtitlePicker'

interface VideoActionsProps {
  isHost: boolean
  videoUrl: string | null
  isP2PVideo: boolean
  subtitleName?: string | null
  onUploadSubtitle?: (file: File) => void
  fileObject: File | null
  showSaveFilePicker: (file: File) => void
  pickFile: () => void
}

export const VideoActions = ({
  isHost,
  videoUrl,
  isP2PVideo,
  subtitleName,
  onUploadSubtitle,
  fileObject,
  showSaveFilePicker,
  pickFile,
}: VideoActionsProps) => {
  if (!videoUrl) return null

  return (
    <div className="flex shrink-0 flex-col gap-3 border-t border-gray-100 bg-white p-4 pb-6">
      {/* Subtitle Section (Host Only) */}
      {isHost && onUploadSubtitle && (
        <SubtitlePicker name={subtitleName} onSelect={onUploadSubtitle} />
      )}

      <div className="flex justify-center gap-3">
        {/* P2P Video Export Button (Persistent) */}
        {isP2PVideo && fileObject && (
          <button
            onClick={() => showSaveFilePicker(fileObject)}
            className="group flex flex-1 items-center justify-center gap-2 rounded-2xl bg-indigo-50 px-4 py-3 text-xs font-bold text-indigo-600 transition-all hover:bg-indigo-100 active:scale-95"
          >
            <span className="rounded-lg bg-white p-1.5 text-indigo-600 shadow-sm transition-transform group-hover:scale-110">
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                />
              </svg>
            </span>
            保存视频
          </button>
        )}

        <button
          onClick={pickFile}
          className="group flex flex-1 items-center justify-center gap-2 rounded-2xl border border-gray-100 bg-white px-4 py-3 text-xs font-bold text-gray-500 transition-all hover:bg-indigo-50 hover:text-indigo-600"
        >
          <span className="rounded-lg bg-gray-100 p-1.5 transition-colors group-hover:bg-indigo-200 group-hover:text-indigo-700">
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
          </span>
          更换视频
        </button>
      </div>
    </div>
  )
}
