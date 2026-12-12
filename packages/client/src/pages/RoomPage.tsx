import { subtitleFormat } from '@/features/subtitle/subtitle'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
  useLayoutEffect,
  memo,
} from 'react'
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
import { pendingOffer } from '@/features/transfer/transferInbox'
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
import { VideoActions } from '@/features/player/VideoActions'
import { RoomPanel, type PanelTab } from '@/features/room/RoomPanel'
import {
  publicationIntent,
  type Publication,
} from '@/features/player/localMedia'
import { invitationToken } from '@/features/room/roomLink'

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
  if (invitationToken(location.hash))
    return <Navigate replace to={{ ...location, hash: '' }} />
  return <ActiveRoom key={instanceId} instanceId={instanceId ?? undefined} />
}

const ActiveRoom = memo(function ActiveRoom({
  instanceId,
}: {
  instanceId?: string
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [tab, setTab] = useState<PanelTab>('chat')
  const {
    active: picker,
    open: openPicker,
    close: closePicker,
  } = useSourcePicker()
  const [focusShare, setFocusShare] = useState<{ id: string } | null>(null)
  const openChat = useCallback(() => {
    setSidebarOpen(true)
    setTab('chat')
  }, [])
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        const incoming = pendingOffer(state)
        if (incoming && incoming !== pendingOffer(previous)) openChat()
      }),
    [openChat],
  )
  const showMessage = useCallback(
    async (id: string) => {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen()
        } catch {
          return void toast.error('请先退出全屏查看分享')
        }
      }
      openChat()
      setFocusShare({ id })
    },
    [openChat],
  )
  useLayoutEffect(() => {
    if (!focusShare) return
    const card = document.getElementById('share-' + focusShare.id)
    const log = card?.closest('[role="log"]')
    if (card && log)
      log.scrollTop +=
        card.getBoundingClientRect().top - log.getBoundingClientRect().top - 8
    card?.focus({ preventScroll: true })
  }, [focusShare])
  const [confirmation, setConfirmation] = useState<
    'leave' | 'pick' | 'drop' | null
  >(null)
  const [sharing, setSharing] = useState(false)
  const [droppedFile, setDroppedFile] = useState<{
    file: File
    publication: Publication
  } | null>(null)
  const navigate = useNavigate()
  const users = useAppStore(s => s.users)
  const leave = useAppStore(s => s.leaveRoom)
  const videoRef = useRef<HTMLVideoElement>(null)
  const layoutRef = useRef<HTMLElement>(null)
  const hostFile = useAppStore(s => roomFile(s.media))
  const online = useAppStore(s =>
    s.media.source?.kind === 'online' ? s.media.source : null,
  )
  const isHost = useAppStore(
    s => !!s.currentUser && s.currentUser.id === s.hostId,
  )
  const {
    publication,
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
    useVideoSync(videoRef, publication, identity)
  const { subtitle, handleUploadSubtitle, removeSubtitle } =
    useSubtitle(identity)
  const p2p = useP2PManager(receiveFile, localUrl, getGeneration)
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), [])
  // Android resizes the layout viewport, while iOS may only resize its visual viewport.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let frame = 0
    const resize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const root = layoutRef.current
        if (!root) return
        if (
          Math.abs(viewport.scale - 1) < 0.01 &&
          window.innerHeight - viewport.height > 4
        )
          root.style.setProperty(
            '--usable-viewport-height',
            Math.round(viewport.height) + 'px',
          )
        else root.style.removeProperty('--usable-viewport-height')
      })
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', resize)
    }
  }, [])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !document.querySelector('dialog[open],:popover-open,.source-picker') &&
        !document.fullscreenElement
      )
        setSidebarOpen(true)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])

  const canShare = !!fileIdentity && sameFile(fileIdentity, hostFile)
  const shareContext = useMemo(
    () => ({
      p2p,
      matchesVideo: canShare,
      retry: (peerId: string) => p2p.actions.shareFile(fileObject, [peerId]),
      showMessage,
    }),
    [p2p, canShare, fileObject, showMessage],
  )
  const share = useCallback(() => {
    if (!canShare || !fileObject) return
    const peers = users.filter(u => u.id !== useAppStore.getState().hostId)
    if (!peers.length) return void toast.error('房间里还没有其他成员')
    openChat()
    setSharing(true)
  }, [fileObject, canShare, users, openChat])
  const requestPick = () => {
    if (p2p.actions.hasActive() || (isHost && hasVideo)) setConfirmation('pick')
    else void pickFile()
  }
  const requestLeave = () => {
    if (p2p.actions.hasActive()) setConfirmation('leave')
    else {
      leave()
      navigate('/')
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
        if (p2p.actions.hasActive() || (isHost && hasVideo)) {
          setDroppedFile({
            file,
            publication: publicationIntent(useAppStore.getState()),
          })
          setConfirmation('drop')
        } else void setVideoFile(file)
      } else toast.error('不支持的文件格式')
    },
    [
      handleUploadSubtitle,
      setVideoFile,
      p2p.actions,
      online,
      isHost,
      hasVideo,
      closePicker,
    ],
  )

  const requiredVideo =
    !isHost &&
    !isReading &&
    !verificationFailed &&
    hostFile &&
    !sameFile(fileIdentity, hostFile)
      ? hostFile.fileName
      : undefined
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
                youtubeId={
                  online?.player === 'youtube' ? online.videoId : undefined
                }
                streamStatus={streamStatus}
                retryStream={retryStream}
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
                onPick={requestPick}
                subtitle={subtitle}
                onLink={() => openPicker('')}
              />
              {picker && (
                <SourcePicker
                  initialLink={picker.link}
                  revision={picker.revision}
                  onPick={requestPick}
                  onClose={closePicker}
                />
              )}
            </StageFrame>
            {hasVideo && !requiredVideo && (
              <VideoActions
                key={onlineKey ?? videoUrl}
                playback={
                  videoUrl && !streamStatus
                    ? { videoRef, followState, triggerResync }
                    : undefined
                }
                file={fileObject}
                canShare={canShare}
                received={isP2PVideo}
                subtitleName={subtitle?.name ?? null}
                onSubtitle={handleUploadSubtitle}
                onRemoveSubtitle={removeSubtitle}
                onChange={isHost ? () => openPicker() : requestPick}
                onShare={share}
                onSave={saveFile}
              />
            )}
          </section>
          {confirmation && (
            <Dialog
              title={confirmation === 'leave' ? '离开放映室？' : '更换影片？'}
              onCancel={() => {
                setConfirmation(null)
                setDroppedFile(null)
              }}
            >
              <p className="mb-4">
                {confirmation === 'leave' ? (
                  '当前文件分享尚未结束，此操作将取消正在进行的传输。'
                ) : (
                  <>
                    {droppedFile && (
                      <strong className="block break-all">
                        {droppedFile.file.name}
                      </strong>
                    )}
                    换片后将重置房间进度和字幕，结束当前分享。本地文件需单独分享给成员。
                  </>
                )}
              </p>
              <div className="flex gap-2">
                <button
                  className="rounded-xl border px-4 py-2"
                  onClick={() => {
                    setConfirmation(null)
                    setDroppedFile(null)
                  }}
                >
                  返回
                </button>
                <button
                  className="bg-accent text-on-accent rounded-xl px-4 py-2"
                  onClick={() => {
                    if (confirmation === 'leave') {
                      leave()
                      navigate('/')
                    } else if (confirmation === 'drop' && droppedFile)
                      void setVideoFile(
                        droppedFile.file,
                        droppedFile.publication,
                      )
                    else void pickFile()
                    setDroppedFile(null)
                    setConfirmation(null)
                  }}
                >
                  确认{confirmation === 'leave' ? '离开' : '更换'}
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
          <RoomPanel tab={tab} onTabChange={setTab} open={sidebarOpen} />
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
