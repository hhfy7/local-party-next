import { useState, useRef, useCallback, memo, type Ref } from 'react'
import type { Subtitle, FollowState } from '@local-party/shared'
import { VideoPlayer } from '@/features/player/VideoPlayer'
import { VideoEmptyState } from '@/features/player/VideoEmptyState'

interface VideoStageProps {
  videoUrl: string | null
  requiredVideo?: string
  isReading: boolean
  verificationText: string
  onCancelVerification: () => void
  verificationFailed: boolean
  ref: Ref<HTMLVideoElement>
  isSidebarOpen: boolean
  onToggleSidebar: () => void
  followState: FollowState
  triggerResync: () => void
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onPick: () => void
  subtitle: Subtitle | null
  onFileDrop?: (file: File) => void
}

export const VideoStage = memo(function VideoStage({
  videoUrl,
  requiredVideo,
  isReading,
  verificationText,
  onCancelVerification,
  verificationFailed,
  isSidebarOpen,
  onToggleSidebar,
  followState,
  triggerResync,
  cachedFileHandle,
  onRestore,
  onPick,
  subtitle,
  onFileDrop,
  ref,
}: VideoStageProps) {
  const showVideo = videoUrl && !requiredVideo
  const leftPanelBg = showVideo ? 'bg-black' : 'bg-transparent'

  // --- 拖拽交互逻辑 ---
  const [isDragging, setIsDragging] = useState(false)
  const dragCounter = useRef(0)
  const [mediaError, setMediaError] = useState<{
    url: string | null
    message: string
  } | null>(null)

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current += 1
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true)
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = Math.max(0, dragCounter.current - 1)
    if (dragCounter.current === 0) {
      setIsDragging(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // 必须阻止默认行为才能触发 drop
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    dragCounter.current = 0

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0]
      onFileDrop?.(file)
      e.dataTransfer.clearData()
    }
  }

  const handleVideoError = useCallback(
    (event: React.SyntheticEvent<HTMLVideoElement>) => {
      const error = event.currentTarget.error

      let msg = '视频播放出错'
      if (error) {
        switch (error.code) {
          case 3: // MEDIA_ERR_DECODE
            msg = '解码失败：浏览器不支持此视频编码 (如 H.265/ProRes)'
            break
          case 4: // MEDIA_ERR_SRC_NOT_SUPPORTED
            msg = '格式不支持：浏览器无法播放此容器格式 (如 AVI/WMV)'
            break
          default:
            msg = `播放错误 (Code: ${error.code})`
        }
      }
      console.error('[VideoStage]', msg, error)
      setMediaError({ url: videoUrl, message: msg })
    },
    [videoUrl],
  )

  return (
    <div
      className={`video-stage relative w-full shrink-0 md:h-full md:min-w-0 md:flex-1 ${
        showVideo ? 'video-stage-active h-[35dvh]' : 'h-auto'
      } ${leftPanelBg}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* --- 拖拽遮罩层 --- */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-indigo-950/70">
          <div className="rounded-[2rem] border-4 border-dashed border-white/50 bg-white/10 p-8 text-center text-white shadow-xl">
            <svg
              className="mx-auto mb-4 h-16 w-16"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M3 7V5a1 1 0 011-1h5l2 3h9a1 1 0 011 1v2M3 7v12a1 1 0 001 1h15l3-10H7L4 20"
              />
            </svg>
            <h3 className="text-2xl font-bold tracking-tight">
              松开以打开文件
            </h3>
            <p className="mt-2 text-white/80">
              视频将在本机打开。房主也可以拖入 SRT 或 VTT 字幕同步给成员。
            </p>
          </div>
        </div>
      )}

      {/* Toggle Button (Desktop Only) */}
      <button
        onClick={onToggleSidebar}
        aria-label={isSidebarOpen ? '收起房间侧栏' : '展开房间侧栏'}
        aria-expanded={isSidebarOpen}
        className={`absolute top-6 right-6 z-30 hidden rounded-full border border-white/10 p-3 shadow-sm transition-colors duration-150 md:block ${
          showVideo
            ? 'bg-black/20 text-white/70 hover:bg-black/40 hover:text-white'
            : 'bg-white/60 text-gray-500 ring-1 ring-gray-200/50 hover:bg-white hover:text-indigo-600'
        } ${isSidebarOpen ? 'rotate-180' : ''}`}
      >
        <svg
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13 5l7 7-7 7M5 5l7 7-7 7"
          />
        </svg>
      </button>

      <div className="relative flex h-full w-full items-center justify-center p-4 md:p-8">
        {/* --- 掉队提示按钮 (仅在手动暂停掉队时显示) --- */}
        {(followState === 'local' || followState === 'blocked') &&
          showVideo && (
            <button
              onClick={triggerResync}
              className="absolute top-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-orange-200 bg-orange-100/90 px-3 py-1.5 text-[10px] font-bold text-orange-700 shadow-sm transition-colors hover:bg-orange-200 md:top-12 md:gap-2 md:px-4 md:py-2 md:text-xs"
            >
              <span className="relative flex h-1.5 w-1.5 md:h-2 md:w-2">
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-orange-500 md:h-2 md:w-2"></span>
              </span>
              {followState === 'blocked' ? '播放受限' : '本地观看'} ·
              点击同步并播放
            </button>
          )}

        {!showVideo && (
          <VideoEmptyState
            cachedFileHandle={cachedFileHandle}
            onRestore={onRestore}
            onPick={onPick}
            requiredVideo={requiredVideo}
            isReading={isReading}
          />
        )}
        {videoUrl && (
          <div className="h-full w-full" hidden={Boolean(requiredVideo)}>
            {(isReading ||
              verificationFailed ||
              mediaError?.url === videoUrl) && (
              <div
                role="status"
                className="absolute top-2 left-2 z-20 max-w-[80%] rounded-lg bg-gray-900/95 px-3 py-2 text-xs text-white"
              >
                {mediaError?.url === videoUrl
                  ? mediaError.message
                  : verificationFailed
                    ? '视频验证失败，请重新选择'
                    : '正在验证视频 · ' + verificationText}
                {isReading && (
                  <button
                    onClick={onCancelVerification}
                    className="ml-2 underline"
                  >
                    取消验证
                  </button>
                )}
                {(verificationFailed || mediaError?.url === videoUrl) && (
                  <button onClick={onPick} className="ml-2 underline">
                    重新选择
                  </button>
                )}
              </div>
            )}
            <VideoPlayer
              key={videoUrl}
              ref={ref}
              src={videoUrl}
              subtitle={subtitle}
              onError={handleVideoError}
            />
          </div>
        )}
      </div>
    </div>
  )
})
