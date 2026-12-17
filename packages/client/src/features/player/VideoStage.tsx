import { report } from '@/features/room/diagnostics'
import type { YouTubeIssue } from './youtube/YouTubePlayer'
import { type ReactNode, lazy, Suspense, useRef, memo, type Ref } from 'react'
import type { Subtitle, FollowState, OnlineVideo } from '@local-party/shared'
import { VideoPlayer } from '@/features/player/VideoPlayer'
import { VideoEmptyState } from '@/features/player/VideoEmptyState'

const YouTubePlayer = lazy(() => import('./youtube/YouTubePlayer'))

interface VideoStageProps {
  youtube?: Extract<OnlineVideo, { player: 'youtube' }> | undefined
  videoUrl: string | null
  onlineKey: string | null
  seriesStart?: number | undefined
  recovery: ReactNode
  selecting: boolean
  onFullscreen: (value: boolean) => void
  onFailedFile: (value: string | null) => void
  onYoutubeIssue: (value: YouTubeIssue | null) => void
  requiredVideo?: string | undefined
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
  onLink: () => void
  subtitle: Subtitle | null
}

export const VideoStage = memo(function VideoStage({
  videoUrl,
  youtube,
  onlineKey,
  seriesStart,
  recovery,
  selecting,
  onFullscreen,
  onFailedFile,
  onYoutubeIssue,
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
  onLink,
  subtitle,
  ref,
}: VideoStageProps) {
  const consent = useRef(false)
  const showVideo = videoUrl && !requiredVideo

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
          onIssue={onYoutubeIssue}
        />
      </Suspense>
    )

  return (
    <div
      className={`video-stage relative ${showVideo ? 'video-stage-active bg-black' : ''}`}
    >
      <div className="relative flex h-full w-full items-center justify-center">
        {showVideo && !recovery && followState === 'waiting' && (
          <span role="status" className="playback-notice">
            缓冲等待
          </span>
        )}
        {!showVideo && (
          <VideoEmptyState
            cachedFileHandle={cachedFileHandle}
            onRestore={onRestore}
            onPick={onPick}
            requiredVideo={requiredVideo}
            onLink={onLink}
          />
        )}
        {videoUrl && (
          <div className="h-full w-full" hidden={Boolean(requiredVideo)}>
            {!recovery && (isReading || verificationFailed) && (
              <div
                role="status"
                className="absolute top-2 left-2 z-20 max-w-[80%] rounded-lg bg-gray-900/95 px-3 py-2 text-xs text-white"
              >
                {verificationFailed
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
                {verificationFailed && (
                  <button onClick={onPick} className="ml-2 underline">
                    重新选择
                  </button>
                )}
              </div>
            )}
            <VideoPlayer
              key={
                seriesStart !== undefined
                  ? 'series-' + seriesStart
                  : (onlineKey ?? videoUrl)
              }
              recovery={recovery}
              selecting={selecting}
              onFullscreen={onFullscreen}
              onFailedFile={onFailedFile}
              ref={ref}
              src={videoUrl}
              subtitle={subtitle}
              onError={
                onlineKey === null
                  ? () => {
                      if (isReading)
                        report({
                          kind: 'player',
                          playing: false,
                          issue: 'previewError',
                        })
                      onFailedFile(videoUrl)
                    }
                  : undefined
              }
              followState={followState}
              triggerResync={triggerResync}
            />
          </div>
        )}
      </div>
    </div>
  )
})
