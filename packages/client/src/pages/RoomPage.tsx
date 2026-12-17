import type { YouTubeIssue } from '@/features/player/youtube/YouTubePlayer'
import { subtitleFormat } from '@/features/subtitle/subtitle'
import { useCallback, useRef, useState, useMemo, memo } from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { Dialog } from '@/components/ui/Dialog'
import { formatFileSize } from '@/utils/fileHelpers'
import { onlineSessionKey, roomFile, sameFile } from '@local-party/shared'
import { useShallow } from 'zustand/react/shallow'
import { playbackIdentity } from '@/features/player/videoIdentity'
import { useRoomLogic } from '@/features/room/useRoomLogic'
import {
  useFileHandler,
  VIDEO_EXTENSIONS,
} from '@/features/player/useFileHandler'
import { useVideoSync } from '@/features/player/useVideoSync'
import { useRoomLayout } from '@/features/room/useRoomLayout'
import { useP2PManager } from '@/features/transfer/useP2PManager'
import { useSubtitle } from '@/features/subtitle/useSubtitle'
import { RoomEntry } from '@/features/room/RoomEntry'
import {
  LoadingScreen,
  RoomNotFoundScreen,
} from '@/components/ui/StatusScreens'
import { SharePicker } from '@/features/transfer/SharePicker'
import { ShareContext } from '@/features/transfer/shareContext'
import { StageFrame } from '@/features/player/StageFrame'
import { VideoStage } from '@/features/player/VideoStage'
import { RoomHeader } from '@/features/room/RoomHeader'
import { SourcePicker } from '@/features/player/SourcePicker'
import { useSourcePicker } from '@/features/player/useSourcePicker'
import { Recommendations } from '@/features/chat/Recommendation'
import { UpNext } from '@/features/player/UpNext'
import { useUpNext } from '@/features/player/useUpNext'
import { PlaybackRecovery } from '@/features/player/PlaybackRecovery'
import { joinedRoom, recoveryReason } from '@/features/player/playback/recovery'
import { VideoActions } from '@/features/player/VideoActions'
import { RoomPanel } from '@/features/room/RoomPanel'
import { roomPath, invitationToken } from '@/features/room/roomLink'

export function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>()
  const { search, hash } = useLocation()
  if (!roomId) return <Navigate replace to="/" />
  if (roomId !== roomId.toUpperCase())
    return (
      <Navigate
        replace
        to={{ pathname: `/room/${roomId.toUpperCase()}`, search, hash }}
      />
    )
  return <RoomGate key={roomId} roomId={roomId} />
}

function RoomGate({ roomId }: { roomId: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  const instanceId = useAppStore(s => s.instanceId)
  const joined = useAppStore(s => s.currentUser?.roomId === roomId)
  const {
    roomMissing,
    isAutoJoining,
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError,
    joining,
  } = useRoomLogic(roomId)
  if (roomMissing)
    return (
      <RoomNotFoundScreen
        roomId={roomId}
        onBack={() => navigate('/')}
        onCreateNew={handleCreate}
        pending={joining}
      />
    )
  if (isAutoJoining && !joined)
    return <LoadingScreen onBack={() => navigate('/')} />
  if (!joined)
    return (
      <RoomEntry
        invitation={{
          roomId,
          onJoin: handleJoin,
          inviteStatus,
          error: joinError,
          pending: joining,
        }}
      />
    )
  if (
    instanceId &&
    (invitationToken(location.hash) ||
      !new URLSearchParams(location.search).has('session'))
  )
    return <Navigate replace to={roomPath({ roomId, instanceId })} />
  return <ActiveRoom key={instanceId} instanceId={instanceId ?? undefined} />
}

const ActiveRoom = memo(function ActiveRoom({
  instanceId,
}: {
  instanceId: string | undefined
}) {
  const {
    layoutRef,
    sidebarOpen,
    toggleSidebar,
    tab,
    setTab,
    openChat,
    showMessage,
  } = useRoomLayout()
  const [leaving, setLeaving] = useState(false)
  const [sharing, setSharing] = useState(false)
  const navigate = useNavigate()
  const users = useAppStore(s => s.users)
  const leave = useAppStore(s => s.leaveRoom)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hostFile = useAppStore(s => roomFile(s.media))
  const online = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source : null,
  )
  const isHost = useAppStore(
    s => !!s.currentUser && s.currentUser.id === s.hostId,
  )
  const {
    publication,
    pending,
    openQueuedFile,
    cancelSelection,
    receiveFile,
    getGeneration,
    cancelVerification,
    verifiedBytes,
    saveFile,
    cachedFileHandle,
    fileObject,
    fileIdentity,
    isReading,
    verificationFailed,
    isP2PVideo,
    handleInputSelect,
    restoreCachedVideo,
    pickFile,
    videoUrl: localUrl,
    setVideoFile,
  } = useFileHandler(instanceId)
  const {
    active: picker,
    open: openPicker,
    close: closePicker,
  } = useSourcePicker(publication, fileIdentity)
  const identity = useAppStore(
    useShallow(s => playbackIdentity(s.media, fileIdentity)),
  )
  const onlineKey = useAppStore(s => onlineSessionKey(s.media))
  const hasVideo = !!online || !!localUrl
  const videoUrl = online
    ? online.player === 'native'
      ? online.stream.url
      : null
    : localUrl
  const { followState, triggerResync, streamStatus, retryStream, interrupted } =
    useVideoSync(videoRef, publication, identity)
  const {
    subtitle,
    subtitleName,
    downloading,
    retrySubtitle,
    handleUploadSubtitle,
    removeSubtitle,
  } = useSubtitle(identity)
  const p2p = useP2PManager(receiveFile, localUrl, getGeneration)
  const canShare = !!fileIdentity && sameFile(fileIdentity, hostFile)
  const privatePicker = picker?.messageId ? null : picker
  const previewDisabled = !!picker || !!pending
  const queue = useUpNext(isHost, canShare ? fileObject : null)
  const requiredVideo =
    !isHost &&
    !isReading &&
    !verificationFailed &&
    hostFile &&
    !sameFile(fileIdentity, hostFile)
      ? hostFile.fileName
      : undefined
  const joined = useAppStore(joinedRoom)
  const [failedFile, setFailedFile] = useState<string | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [youtubeIssue, setYoutubeIssue] = useState<YouTubeIssue | null>(null)
  const reason = recoveryReason(
    joined,
    streamStatus,
    !online && !requiredVideo && !!videoUrl && videoUrl === failedFile,
    followState,
    !isHost && interrupted,
  )
  const recovering =
    !!reason || (!!onlineKey && youtubeIssue?.key === onlineKey)
  const recovery = reason && (
    <div className="playback-recovery">
      <PlaybackRecovery
        key={reason}
        reason={reason}
        triggerResync={triggerResync}
        retryStream={retryStream}
      />
    </div>
  )
  const upNext =
    isHost && queue.items.length > 0 ? (
      <UpNext
        queue={queue}
        openFile={openQueuedFile}
        disabled={previewDisabled || isReading || recovering}
      />
    ) : null
  const shareContext = useMemo(
    () => ({
      p2p,
      matchesVideo: canShare,
      openSameFile: !isHost && !isReading && !pending ? pickFile : null,
      retry: (peerId: string) => p2p.actions.shareFile(fileObject, [peerId]),
      showMessage,
    }),
    [
      p2p,
      canShare,
      fileObject,
      showMessage,
      isHost,
      isReading,
      pending,
      pickFile,
    ],
  )
  const share = useCallback(() => {
    if (!canShare || !fileObject) return
    const peers = users.filter(u => u.id !== useAppStore.getState().hostId)
    if (!peers.length) return void toast.error('房间里还没有其他成员')
    openChat()
    setSharing(true)
  }, [fileObject, canShare, users, openChat])
  const requestLeave = () => {
    if (p2p.actions.hasActive()) setLeaving(true)
    else {
      leave()
      void navigate('/')
    }
  }
  const handleFileDrop = useCallback(
    (file: File) => {
      const name = file.name.toLowerCase()
      if (subtitleFormat(name)) {
        if (online?.player === 'youtube')
          return void toast.error('请在 YouTube 播放器中选择字幕')
        void handleUploadSubtitle(file)
      } else if (
        file.type.startsWith('video/') ||
        VIDEO_EXTENSIONS.some(ext => name.endsWith(ext))
      ) {
        if (online && !isHost)
          return void toast.error('只有房主可以更换在线影片')
        closePicker()
        void setVideoFile(file)
      } else toast.error('不支持的文件格式')
    },
    [handleUploadSubtitle, setVideoFile, online, isHost, closePicker],
  )

  return (
    <ShareContext.Provider value={shareContext}>
      <main
        ref={layoutRef}
        className="room-layout bg-page relative flex h-[100dvh] flex-col overflow-hidden"
      >
        <RoomHeader
          onLeave={requestLeave}
          sidebarOpen={sidebarOpen}
          onToggle={toggleSidebar}
        />
        <div className={`room-body ${sidebarOpen ? 'sidebar-open' : ''}`}>
          <section className="cinema-main">
            <StageFrame onFileDrop={handleFileDrop}>
              <VideoStage
                ref={videoRef}
                videoUrl={videoUrl}
                onlineKey={onlineKey}
                seriesStart={online?.series?.startRevision}
                youtube={online?.player === 'youtube' ? online : undefined}
                recovery={recovery}
                selecting={previewDisabled}
                onFullscreen={setFullscreen}
                onFailedFile={setFailedFile}
                onYoutubeIssue={setYoutubeIssue}
                requiredVideo={requiredVideo}
                isReading={isReading}
                verificationFraction={
                  fileObject?.size ? verifiedBytes / fileObject.size : 0
                }
                verificationText={
                  fileObject
                    ? formatFileSize(verifiedBytes) +
                      ' / ' +
                      formatFileSize(fileObject.size)
                    : ''
                }
                onCancelVerification={cancelVerification}
                verificationFailed={verificationFailed}
                followState={followState}
                triggerResync={triggerResync}
                cachedFileHandle={cachedFileHandle}
                onRestore={restoreCachedVideo}
                onPick={pickFile}
                subtitle={subtitle}
                onLink={() => openPicker('')}
              />
              {downloading && !privatePicker && (
                <div
                  role="status"
                  className="absolute top-2 right-2 z-10 rounded-lg bg-black/80 px-3 py-2 text-xs text-white"
                >
                  {retrySubtitle ? (
                    <button onClick={retrySubtitle} className="underline">
                      字幕加载失败，点击重试
                    </button>
                  ) : (
                    '正在加载字幕…'
                  )}
                </div>
              )}
              {privatePicker && (
                <SourcePicker
                  initialLink={privatePicker.link}
                  revision={privatePicker.revision}
                  queue={queue}
                  onPick={pickFile}
                  onClose={closePicker}
                />
              )}
            </StageFrame>
            {(!hasVideo || requiredVideo) && !joined && recovery}
            {!hasVideo && upNext}
            {hasVideo && !requiredVideo && (
              <VideoActions
                upNext={upNext}
                recovery={videoUrl && !fullscreen && recovery}
                recovering={recovering}
                replaceRequired={
                  youtubeIssue?.key === onlineKey && youtubeIssue.replace
                }
                key={onlineKey ?? videoUrl}
                playback={
                  videoUrl && !recovering
                    ? { videoRef, followState }
                    : undefined
                }
                file={fileObject}
                canShare={canShare}
                received={isP2PVideo}
                subtitleName={subtitleName}
                onSubtitle={handleUploadSubtitle}
                onRemoveSubtitle={removeSubtitle}
                onChange={isHost ? () => openPicker() : pickFile}
                onShare={share}
                onSave={saveFile}
              />
            )}
          </section>
          {leaving && (
            <Dialog title="离开放映室？" onCancel={() => setLeaving(false)}>
              <p className="mb-4">
                当前文件分享尚未结束，此操作将取消正在进行的传输。
              </p>
              <div className="flex gap-2">
                <button
                  className="rounded-xl border px-4 py-2"
                  onClick={() => setLeaving(false)}
                >
                  返回
                </button>
                <button
                  className="bg-accent text-on-accent rounded-xl px-4 py-2"
                  onClick={() => {
                    leave()
                    void navigate('/')
                  }}
                >
                  确认离开
                </button>
              </div>
            </Dialog>
          )}
          {pending && (
            <Dialog
              title={hasVideo ? '更换影片？' : '确认选片'}
              onCancel={cancelSelection}
            >
              <strong className="block break-all">{pending.file.name}</strong>
              <p className="text-muted mt-1 text-sm">
                {formatFileSize(pending.file.size)}
              </p>
              <p className="my-4 text-sm leading-relaxed">
                {pending.publication ? (
                  <>
                    {hasVideo && '换片将重置房间进度和字幕，结束当前分享。'}
                    验证后成员可见文件名、大小和校验值。视频仅在另行分享并被接受后直传。
                    {isHost && '加入待播只在本页保留文件。'}
                  </>
                ) : (
                  '打开本地文件将取消当前接收。文件信息仅在本机比对。'
                )}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  className="rounded-xl border px-4 py-2"
                  onClick={cancelSelection}
                >
                  返回
                </button>
                {pending.publication && isHost && (
                  <button
                    className="border-line rounded-xl border px-3 py-2"
                    onClick={() => {
                      queue.add({
                        kind: 'file',
                        file: pending.file,
                        handle: pending.handle,
                      })
                      cancelSelection()
                    }}
                  >
                    加入待播
                  </button>
                )}
                <button
                  className="bg-accent text-on-accent rounded-xl px-4 py-2"
                  onClick={pending.confirm}
                >
                  {hasVideo ? '确认更换' : '确认打开'}
                </button>
              </div>
            </Dialog>
          )}
          {sharing && hostFile && isHost && canShare && (
            <SharePicker
              users={users.filter(
                user => user.id !== useAppStore.getState().hostId,
              )}
              file={hostFile}
              onShare={targets => {
                p2p.actions.shareFile(fileObject, targets)
                setSharing(false)
              }}
              onCancel={() => setSharing(false)}
            />
          )}
          <Recommendations
            host={
              isHost
                ? {
                    open: openPicker,
                    active: picker,
                    close: closePicker,
                    queue,
                    disabled: previewDisabled || isReading,
                  }
                : null
            }
          >
            <RoomPanel tab={tab} onTabChange={setTab} open={sidebarOpen} />
          </Recommendations>
        </div>
        <input
          id="hidden-file-input"
          type="file"
          accept="video/*"
          disabled={!!online && !isHost}
          onChange={handleInputSelect}
          className="hidden"
        />
      </main>
    </ShareContext.Provider>
  )
})
