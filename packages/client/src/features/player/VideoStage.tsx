import type { StreamStatus } from './playback/StreamRecovery'
import {
  lazy,
  Suspense,
  useState,
  useRef,
  useCallback,
  memo,
  type Ref,
} from 'react'
import type { Subtitle, FollowState } from '@local-party/shared'
import { VideoPlayer } from '@/features/player/VideoPlayer'
import { VideoEmptyState } from '@/features/player/VideoEmptyState'

const YouTubePlayer = lazy(() => import('./youtube/YouTubePlayer'))

interface VideoStageProps {
  youtubeId?: string
  videoUrl: string | null
  onlineKey: string | null
  streamStatus: StreamStatus
  retryStream: () => void
  requiredVideo?: string
  isReading: boolean
  verificationFraction: number
  verificationText: string
  onCancelVerification: () => void
  verificationFailed: boolean
  ref: Ref<HTMLVideoElement>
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
  youtubeId,
  onlineKey,
  streamStatus,
  retryStream,
  requiredVideo,
  isReading,
  verificationText,
  verificationFraction,
  onCancelVerification,
  verificationFailed,
  followState,
  triggerResync,
  cachedFileHandle,
  onRestore,
  onPick,
  subtitle,
  onFileDrop,
  ref,
}: VideoStageProps) {
  const consent = useRef(false)
  const showVideo = videoUrl && !requiredVideo
  const leftPanelBg = showVideo ? 'bg-black' : 'stage-idle'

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

  if (youtubeId && onlineKey)
    return (
      <div
        className="youtube-stage"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <Suspense fallback={<p role="status">正在加载 YouTube…</p>}>
          <YouTubePlayer
            key={onlineKey}
            sessionKey={onlineKey}
            videoId={youtubeId}
            consent={consent}
          />
        </Suspense>
      </div>
    )

  return (
    <div
      className={`video-stage relative min-h-0 w-full shrink-0 md:min-w-0 md:flex-1 ${
        showVideo ? 'video-stage-active h-[35dvh]' : 'h-auto'
      } ${leftPanelBg}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* --- 拖拽遮罩层 --- */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/75">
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
              视频将在本机打开。房主也可以拖入 SRT、VTT 或 ASS 字幕同步给成员。
            </p>
          </div>
        </div>
      )}

      <div className="relative flex h-full w-full items-center justify-center p-3 md:p-4">
        {/* --- 掉队提示按钮 (仅在手动暂停掉队时显示) --- */}
        {(followState === 'local' || followState === 'blocked') &&
          showVideo &&
          !streamStatus && (
            <button
              onClick={triggerResync}
              className="border-line bg-attention-soft text-attention hover:bg-attention-soft absolute top-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10px] font-bold shadow-sm transition-colors md:top-12 md:gap-2 md:px-4 md:py-2 md:text-xs"
            >
              <span className="relative flex h-1.5 w-1.5 md:h-2 md:w-2">
                <span className="bg-attention relative inline-flex h-1.5 w-1.5 rounded-full md:h-2 md:w-2"></span>
              </span>
              {followState === 'blocked'
                ? '点击播放并追赶'
                : '本地观看 · 追赶房主'}
            </button>
          )}

        {showVideo &&
          !streamStatus &&
          (followState === 'waiting' || followState === 'offline') && (
            <span role="status" className="playback-notice">
              {followState === 'offline' ? '连接中断' : '缓冲等待'}
            </span>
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
                  <>
                    <div
                      className="verification-track"
                      role="progressbar"
                      aria-label="影片验证"
                      aria-valuenow={Math.round(verificationFraction * 100)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <i
                        style={{ transform: `scaleX(${verificationFraction})` }}
                      />
                    </div>
                    <button
                      onClick={onCancelVerification}
                      className="ml-2 underline"
                    >
                      取消验证
                    </button>
                  </>
                )}
                {(verificationFailed || mediaError?.url === videoUrl) && (
                  <button onClick={onPick} className="ml-2 underline">
                    重新选择
                  </button>
                )}
              </div>
            )}
            <VideoPlayer
              key={onlineKey ?? videoUrl}
              streamStatus={streamStatus}
              retryStream={retryStream}
              ref={ref}
              src={videoUrl}
              subtitle={subtitle}
              onError={onlineKey === null ? handleVideoError : undefined}
              followState={followState}
            />
          </div>
        )}
      </div>
    </div>
  )
})
