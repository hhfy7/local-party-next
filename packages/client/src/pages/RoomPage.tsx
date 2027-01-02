import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { subtitleFormat } from '@/features/subtitle/subtitle'
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  memo,
} from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { MaintenanceNotice } from '@/components/ui/MaintenanceNotice'
import { ClientUpdateNotice } from '@/components/ui/ClientUpdateNotice'
import { Dialog } from '@/components/ui/Dialog'
import { formatFileSize } from '@/utils/fileHelpers'
import {
  formatDuration,
  onlineSessionKey,
  roomFile,
  sameFile,
  type User,
} from '@local-party/shared'
import { useShallow } from 'zustand/react/shallow'
import { playbackIdentity } from '@/features/player/videoIdentity'
import {
  canPublish,
  publicationIntent,
  type Publication,
} from '@/features/player/localMedia'
import { useRoomLogic } from '@/features/room/useRoomLogic'
import { useFileHandler } from '@/features/player/useFileHandler'
import { isVideoFile } from '@/features/player/videoFiles'
import { useVideoSync } from '@/features/player/useVideoSync'
import { preventFileNavigation } from '@/components/ui/useFileDrop'
import { useArrivals } from '@/features/room/useArrivals'
import { ArrivalContext } from '@/features/room/sceneMotion'
import { useRoomLayout } from '@/features/room/useRoomLayout'
import { useP2PManager } from '@/features/transfer/useP2PManager'
import { useSubtitle } from '@/features/subtitle/useSubtitle'
import { RoomEntry } from '@/features/room/RoomEntry'
import {
  LoadingScreen,
  RoomNotFoundScreen,
} from '@/features/room/StatusScreens'
import { SharePicker } from '@/features/transfer/SharePicker'
import { ShareContext } from '@/features/transfer/shareContext'
import { StageFrame } from '@/features/player/StageFrame'
import { FilePublicationNotice } from '@/features/player/FilePublicationNotice'
import { VideoStage } from '@/features/player/VideoStage'
import { RoomHeader } from '@/features/room/RoomHeader'
import { InitialSelection } from '@/features/player/InitialSelection'
import { OnlineSelection } from '@/features/player/onlineSelection'
import { SourcePicker } from '@/features/player/SourcePicker'
import { useSourcePicker } from '@/features/player/useSourcePicker'
import { Recommendations } from '@/features/chat/Recommendation'
import { UpNext } from '@/features/player/UpNext'
import { useUpNext } from '@/features/player/useUpNext'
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
  const tidyUrl =
    invitationToken(location.hash) ||
    !new URLSearchParams(location.search).has('session')
  return (
    <>
      {tidyUrl && instanceId && (
        <Navigate replace to={roomPath({ roomId, instanceId })} />
      )}
      <ActiveRoom key={instanceId} instanceId={instanceId ?? undefined} />
    </>
  )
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
    shareTarget,
    showMessage,
  } = useRoomLayout()
  const audience = useArrivals()
  const [invited, setInvited] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [sharing, setSharing] = useState<Publication>(null)
  const navigate = useNavigate()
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
    notice,
    onlineSelection,
    publish,
    retryFile,
    interrupted,
    publishPreview,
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
    temporary,
    handleInputSelect,
    restoreCachedVideo,
    pickFile,
    reopenFile,
    videoUrl: localUrl,
    setVideoFile,
  } = useFileHandler(instanceId)
  const { publishing } = onlineSelection
  const replacingFile = !!notice?.attempt.candidate
  const {
    active: picker,
    open: openPicker,
    paste,
    close: closePicker,
  } = useSourcePicker(publication, fileIdentity, replacingFile)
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
  const { followState, triggerResync, streamStatus, retryStream } =
    useVideoSync(videoRef, interrupted ? null : publication, identity, publish)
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
  function changeFilm() {
    if (!privatePicker) return openPicker()
    const panel =
      layoutRef.current?.querySelector<HTMLElement>('.source-picker')
    if (panel)
      (
        panel.querySelector<HTMLInputElement>('input:not(:disabled)') ?? panel
      ).focus()
  }
  const start = useAppStore(s => s.quickStart)
  const authorized = useAppStore(s => !!publicationIntent(s))
  const previewDisabled =
    !authorized || !!notice || !!picker || !!pending || !!start
  const queue = useUpNext(isHost, canShare ? fileObject : null)
  const upNext =
    isHost && queue.items.length > 0 ? (
      <UpNext
        queue={queue}
        openFile={openQueuedFile}
        disabled={previewDisabled || isReading}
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
  if (sharing && !canShare) setSharing(null)
  useLayoutEffect(() => {
    if (!sharing) return
    // A handoff and return may both arrive before React's next render.
    const check = () => {
      if (!canPublish(sharing, useAppStore.getState())) setSharing(null)
    }
    check()
    return useAppStore.subscribe(check)
  }, [sharing])
  const share = useCallback(
    (quick: User | null) => {
      if (!canShare || !fileObject) return
      openChat()
      if (quick) p2p.actions.shareFile(fileObject, quick)
      else setSharing(publicationIntent(useAppStore.getState()))
    },
    [fileObject, canShare, p2p, openChat],
  )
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
      } else if (isVideoFile(file)) {
        if (!file.size) return void toast.error('请选择非空视频文件')
        if (online && !isHost)
          return void toast.error('只有房主可以更换在线影片')
        closePicker()
        if (isHost && hostFile && !canShare && !privatePicker)
          void setVideoFile(file, null)
        else void setVideoFile(file)
      } else toast.error('请选择视频文件')
    },
    [
      handleUploadSubtitle,
      setVideoFile,
      online,
      isHost,
      closePicker,
      hostFile,
      canShare,
      privatePicker,
    ],
  )

  const replacing = hasVideo || !!(pending?.publication && hostFile)
  const requiredVideo =
    !isReading &&
    !verificationFailed &&
    hostFile &&
    !sameFile(fileIdentity, hostFile)
      ? hostFile.fileName
      : undefined
  const room = (
    <ShareContext.Provider value={shareContext}>
      <ClientUpdateNotice
        hasActive={p2p.actions.hasActive}
        save={
          temporary && fileObject ? () => void saveFile(fileObject) : undefined
        }
      />
      <main
        ref={layoutRef}
        onDrop={preventFileNavigation}
        onDragOver={preventFileNavigation}
        className="room-layout bg-page relative flex h-[100dvh] flex-col overflow-hidden"
      >
        <MaintenanceNotice placement="room" />
        <RoomHeader
          onInviteCopied={() => setInvited(true)}
          onLeave={requestLeave}
          sidebarOpen={sidebarOpen}
          onToggle={toggleSidebar}
        />
        <div className={`room-body ${sidebarOpen ? 'sidebar-open' : ''}`}>
          <section className="cinema-main">
            <StageFrame
              onFileDrop={handleFileDrop}
              busy={!!start || !!pending || replacingFile}
            >
              <ArrivalContext value={audience}>
                <VideoStage
                  ref={videoRef}
                  videoUrl={videoUrl}
                  onlineKey={onlineKey}
                  seriesStart={online?.series?.startRevision}
                  youtube={online?.player === 'youtube' ? online : undefined}
                  streamStatus={streamStatus}
                  retryStream={retryStream}
                  requiredVideo={requiredVideo}
                  selectionDisabled={isHost && (!authorized || replacingFile)}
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
                  onRetryFile={retryFile}
                  interrupted={interrupted && !publishing}
                  followState={followState}
                  triggerResync={triggerResync}
                  cachedFileHandle={cachedFileHandle}
                  onRestore={restoreCachedVideo}
                  onReopen={reopenFile}
                  onChange={changeFilm}
                  onPick={pickFile}
                  subtitle={subtitle}
                  onLink={paste}
                  subtitleDownload={
                    downloading && !privatePicker
                      ? { retry: retrySubtitle }
                      : undefined
                  }
                />
              </ArrivalContext>
              {!hasVideo && upNext}
              {start && (
                <InitialSelection
                  start={start}
                  openFile={openQueuedFile}
                  chooseAgain={openPicker}
                />
              )}
              {privatePicker && (
                <SourcePicker
                  initialLink={privatePicker.link}
                  clipboard={privatePicker.clipboard}
                  revision={privatePicker.revision}
                  queue={queue}
                  onPick={pickFile}
                  onClose={closePicker}
                />
              )}
            </StageFrame>
            {notice && (
              <FilePublicationNotice
                notice={notice}
                authorized={authorized}
                title={hostFile?.fileName ?? online?.title}
              />
            )}
            <WaitingForHost />
            {hasVideo && !requiredVideo && (
              <VideoActions
                upNext={upNext}
                key={online?.series?.startRevision ?? onlineKey ?? videoUrl}
                playback={
                  videoUrl && !streamStatus
                    ? { videoRef, followState, triggerResync }
                    : undefined
                }
                file={fileObject}
                canShare={canShare}
                received={isP2PVideo}
                subtitleName={subtitleName}
                onSubtitle={handleUploadSubtitle}
                onRemoveSubtitle={removeSubtitle}
                changeDisabled={replacingFile}
                onChange={isHost ? changeFilm : pickFile}
                onPublishPreview={publishPreview}
                onShare={share}
                onSave={saveFile}
              />
            )}
          </section>
          <OverlayPresence>
            {leaving && (
              <Dialog
                sheet
                title="离开放映室？"
                onCancel={() => setLeaving(false)}
              >
                <p className="mb-4">
                  当前文件分享尚未结束，此操作将取消正在进行的传输。
                </p>
                <div className="flex gap-2">
                  <button
                    autoFocus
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
          </OverlayPresence>
          <OverlayPresence>
            {pending && (
              <Dialog
                anchored
                title={replacing ? '更换影片？' : '确认选片'}
                onCancel={cancelSelection}
              >
                <strong className="block break-all">{pending.file.name}</strong>
                <p className="text-muted mt-1 text-sm">
                  {formatFileSize(pending.file.size)}
                </p>
                <p className="file-disclosure my-4 text-sm leading-relaxed">
                  {pending.publication ? (
                    <>
                      {replacing &&
                        '新影片验证成功并放入房间后，将重置进度和字幕，结束当前分享。'}
                      验证后成员可见文件名、大小和校验值。视频仅在另行分享并被接受后直传。
                      {isHost && '加入待播只在本页保留文件。'}
                    </>
                  ) : (
                    '打开本地文件将取消当前接收。文件信息仅在本机比对。'
                  )}
                </p>
                {publishing && (
                  <p role="status">正在确认上一部影片，请稍后重新选片。</p>
                )}
                <div className="file-confirm-actions bg-panel sticky bottom-0 flex flex-wrap justify-end gap-2">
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
                    disabled={publishing}
                    onClick={pending.confirm}
                  >
                    {replacing ? '确认更换' : '确认打开'}
                  </button>
                </div>
              </Dialog>
            )}
          </OverlayPresence>
          <OverlayPresence>
            {sharing && canShare && hostFile && (
              <SharePicker
                file={hostFile}
                onShare={targets => {
                  p2p.actions.shareFile(fileObject, targets)
                  setSharing(null)
                }}
                onCancel={() => setSharing(null)}
              />
            )}
          </OverlayPresence>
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
            <RoomPanel
              emptyHint={
                isHost && !audience.count
                  ? invited
                    ? '朋友进房后，名字会出现在「成员」里'
                    : '点右上角「邀请朋友」复制链接'
                  : undefined
              }
              arrivals={audience.arrivals}
              queued={queue.items.length}
              shareTarget={shareTarget}
              tab={tab}
              onTabChange={setTab}
              open={sidebarOpen}
            />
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
  return <OnlineSelection value={onlineSelection}>{room}</OnlineSelection>
})

function WaitingForHost() {
  const waiting = useAppStore(
    s =>
      s.connected &&
      s.socket?.id === s.currentUser?.id &&
      !s.users.some(user => user.id === s.hostId && !user.awaitingReceipt),
  )
  const position = useAppStore(s =>
    waiting ? s.media.playback?.timestamp : undefined,
  )
  if (!waiting) return null
  return (
    <div
      role="status"
      className="bg-attention-soft text-body shrink-0 px-4 py-2 text-sm"
    >
      <strong>房主暂时离线，正在等待重新连接。</strong>{' '}
      <span className="text-muted text-xs">
        {position !== undefined &&
          '已暂停在 ' + formatDuration(position) + '，'}
        一分钟内为房主保留位置。
      </span>
    </div>
  )
}
