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
import { handoverSession } from './videoIdentity'

const YouTubePlayer = lazy(() => import('./youtube/YouTubePlayer'))

// The room changes owner before publishing the new revision. Remember the
// owner of the mounted session, not the socket that last reconnected. Keep
// the decoder across a handover, but let the controller adopt the new session.
function useNativePlayerKey(session: string | null, seriesStart?: number) {
  const owner = useAppStore(
    s => s.users.find(user => user.id === s.hostId)?.clientId ?? null,
  )
  const key = seriesStart === undefined ? session : 'series-' + seriesStart
  const [mounted, setMounted] = useState({ session, owner, key })
  const handover = useAppStore(
    s =>
      session !== mounted.session &&
      session !== null &&
      mounted.session !== null &&
      mounted.owner !== null &&
      handoverSession(mounted.owner, mounted.session, {
        hostId: owner,
        media: s.media,
      }) === session,
  )
  if (mounted.session === session) return mounted.key
  const next = { session, owner, key: handover ? mounted.key : key }
  setMounted(next)
  return next.key
}

interface VideoStageProps {
  youtube?: Extract<OnlineVideo, { player: 'youtube' }> | undefined
  videoUrl: string | null
  onlineKey: string | null
  seriesStart?: number | undefined
  streamStatus: StreamStatus
  retryStream: () => void
  requiredVideo?: string | undefined
  selectionDisabled?: boolean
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
  subtitleDownload?: { retry: (() => void) | null } | undefined
}

export const VideoStage = memo(function VideoStage({
  videoUrl,
  youtube,
  onlineKey,
  seriesStart,
  streamStatus,
  retryStream,
  requiredVideo,
  selectionDisabled = false,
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
  subtitleDownload,
  ref,
}: VideoStageProps) {
  const consent = useRef(false)
  const mutedSession = useRef<string | null>(null)
  const hasRoomFile = useAppStore(s => s.media.source?.kind === 'file')
  const showVideo = (videoUrl || onlineKey) && !requiredVideo
  const playerKey = useNativePlayerKey(youtube ? null : onlineKey, seriesStart)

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

  const fileNotice = (isReading || retryNeeded) && (
    <div role="status" className="playback-notice verification-notice">
      <span>
        {interrupted
          ? '影片还未放入房间'
          : mediaError?.url === videoUrl
            ? mediaError.message
            : verificationFailed
              ? '视频验证失败'
              : '正在验证视频 · ' + verificationText}
      </span>
      {isReading ? (
        <>
          <div
            className="verification-track"
            role="progressbar"
            aria-label="影片验证"
            aria-valuenow={Math.round(verificationFraction * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ transform: `scaleX(${verificationFraction})` }} />
          </div>
          <button onClick={onCancelVerification}>取消验证</button>
        </>
      ) : (
        <>
          {onRetryFile && <button onClick={onRetryFile}>重试</button>}
          <button
            disabled={selectionDisabled}
            onClick={hasRoomFile ? onReopen : onPick}
          >
            重新选择
          </button>
        </>
      )}
    </div>
  )

  return (
    <div
      className={`video-stage relative ${showVideo ? 'video-stage-active bg-black' : ''}`}
    >
      <div className="relative flex h-full w-full items-center justify-center">
        {!showVideo && (
          <VideoEmptyState
            cachedFileHandle={cachedFileHandle}
            onRestore={onRestore}
            onReopen={onReopen}
            onChange={onChange}
            onPick={onPick}
            requiredVideo={requiredVideo}
            disabled={selectionDisabled}
            onLink={onLink}
          />
        )}
        {videoUrl !== null && (
          <div className="h-full w-full" hidden={Boolean(requiredVideo)}>
            <VideoPlayer
              key={playerKey ?? videoUrl}
              sessionKey={onlineKey ?? videoUrl}
              notice={
                <>
                  {fileNotice}
                  {subtitleDownload && (
                    <div
                      role="status"
                      className="playback-notice subtitle-notice"
                    >
                      {subtitleDownload.retry ? (
                        <button onClick={subtitleDownload.retry}>
                          字幕加载失败，点击重试
                        </button>
                      ) : (
                        '正在加载字幕…'
                      )}
                    </div>
                  )}
                </>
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
