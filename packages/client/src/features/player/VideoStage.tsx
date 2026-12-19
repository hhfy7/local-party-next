import { useAppStore } from '@/stores/useAppStore'
import { report } from '@/features/room/diagnostics'
import type { StreamStatus } from './playback/StreamRecovery'
import {
  lazy,
  Suspense,
  useRef,
  useState,
  useCallback,
  memo,
  type Ref,
} from 'react'
import type { Subtitle, FollowState, OnlineVideo } from '@local-party/shared'
import { VideoPlayer } from '@/features/player/VideoPlayer'
import { VideoEmptyState } from '@/features/player/VideoEmptyState'

const YouTubePlayer = lazy(() => import('./youtube/YouTubePlayer'))

interface VideoStageProps {
  youtube?: Extract<OnlineVideo, { player: 'youtube' }> | undefined
  videoUrl: string | null
  onlineKey: string | null
  seriesStart?: number | undefined
  streamStatus: StreamStatus
  retryStream: () => void
  requiredVideo?: string | undefined
  isReading: boolean
  verificationFraction: number
  verificationText: string
  onCancelVerification: () => void
  interrupted?: boolean
  onRetryFile?: (() => void) | undefined
  verificationFailed: boolean
  ref: Ref<HTMLVideoElement>
  followState: FollowState
  triggerResync: () => void
  cachedFileHandle: FileSystemFileHandle | null
  onRestore: () => void
  onReopen: () => void
  onChange: () => void
  onPick: () => void
  onLink: () => void
  subtitle: Subtitle | null
}

export const VideoStage = memo(function VideoStage({
  videoUrl,
  youtube,
  onlineKey,
  seriesStart,
  streamStatus,
  retryStream,
  requiredVideo,
  isReading,
  verificationText,
  verificationFraction,
  onCancelVerification,
  interrupted,
  onRetryFile,
  verificationFailed,
  followState,
  triggerResync,
  cachedFileHandle,
  onRestore,
  onReopen,
  onChange,
  onPick,
  onLink,
  subtitle,
  ref,
}: VideoStageProps) {
  const consent = useRef(false)
  const mutedSession = useRef<string | null>(null)
  const offlineHost = useAppStore(s => s.hostId === '')
  const hasRoomFile = useAppStore(s => s.media.source?.kind === 'file')
  const showVideo = videoUrl && !requiredVideo

  const [mediaError, setMediaError] = useState<{
    url: string | null
    message: string
  } | null>(null)

  const retryNeeded =
    interrupted || verificationFailed || mediaError?.url === videoUrl
  const handleVideoError = useCallback(
    (event: React.SyntheticEvent<HTMLVideoElement>) => {
      if (isReading)
        report({ kind: 'player', playing: false, issue: 'previewError' })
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
    [videoUrl, isReading],
  )

  if (youtube && onlineKey)
    return (
      <Suspense
        fallback={
          <p className="youtube-stage" role="status">
            正在加载 YouTube…
          </p>
        }
      >
        <YouTubePlayer
          key={onlineKey}
          sessionKey={onlineKey}
          videoId={youtube.videoId}
          aspectRatio={youtube.part.aspectRatio}
          consent={consent}
          mutedSession={mutedSession}
        />
      </Suspense>
    )

  return (
    <div
      className={`video-stage relative ${showVideo ? 'video-stage-active bg-black' : ''}`}
    >
      <div className="relative flex h-full w-full items-center justify-center">
        {showVideo &&
          !streamStatus &&
          ((followState === 'waiting' && !offlineHost) ||
            followState === 'offline') && (
            <span role="status" className="playback-notice">
              {followState === 'offline' ? '连接中断' : '缓冲等待'}
            </span>
          )}
        {!showVideo && (
          <VideoEmptyState
            cachedFileHandle={cachedFileHandle}
            onRestore={onRestore}
            onReopen={onReopen}
            onChange={onChange}
            onPick={onPick}
            requiredVideo={requiredVideo}
            onLink={onLink}
          />
        )}
        {videoUrl && (
          <div className="h-full w-full" hidden={Boolean(requiredVideo)}>
            {(isReading || retryNeeded) && (
              <div
                role="status"
                className="absolute top-2 left-2 z-20 max-w-[80%] rounded-lg bg-gray-900/95 px-3 py-2 text-xs text-white"
              >
                {interrupted
                  ? '连接已恢复，影片还未放入房间'
                  : mediaError?.url === videoUrl
                    ? mediaError.message
                    : verificationFailed
                      ? '视频验证失败'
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
                {retryNeeded && !isReading && (
                  <>
                    {onRetryFile && (
                      <button
                        className="ml-2 min-h-11 underline"
                        onClick={onRetryFile}
                      >
                        重试
                      </button>
                    )}
                    <button
                      onClick={hasRoomFile ? onReopen : onPick}
                      className="ml-2 min-h-11 underline"
                    >
                      重新选择
                    </button>
                  </>
                )}
              </div>
            )}
            <VideoPlayer
              key={
                seriesStart !== undefined
                  ? 'series-' + seriesStart
                  : (onlineKey ?? videoUrl)
              }
              streamStatus={streamStatus}
              retryStream={retryStream}
              ref={ref}
              src={videoUrl}
              subtitle={subtitle}
              onError={onlineKey === null ? handleVideoError : undefined}
              followState={followState}
              triggerResync={triggerResync}
            />
          </div>
        )}
      </div>
    </div>
  )
})
