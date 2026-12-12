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
import { useP2PManager } from '@/features/transfer/useP2PManager'
import { useSubtitle } from '@/features/subtitle/useSubtitle'
import { JoinModal } from '@/features/room/JoinModal'
import {
  ErrorScreen,
  LoadingScreen,
  RoomNotFoundScreen,
} from '@/components/ui/StatusScreens'
import { SharePicker } from '@/features/transfer/SharePicker'
import { ShareContext } from '@/features/transfer/shareContext'
import { VideoStage } from '@/features/player/VideoStage'
import { RoomHeader } from '@/features/room/RoomHeader'
import { ControlIcon } from '@/components/icons/ControlIcon'
import type { PanelTab } from '@/features/room/MobileTabs'
import { RoomPanel } from '@/features/room/RoomPanel'
import type { ReceivedVideo } from '@/features/transfer/FileReceiver'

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
  const joined = useAppStore(s => s.currentUser?.roomId === roomId)
  const connected = useAppStore(s => s.connected)
  const {
    roomError,
    isAutoJoining,
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError,
    joining,
  } = useRoomLogic(roomId)
  if (roomError?.code === 'room_missing')
    return (
      <RoomNotFoundScreen
        roomId={roomId}
        onBack={() => navigate('/')}
        onCreateNew={handleCreate}
        pending={joining}
      />
    )
  if (roomError)
    return (
      <ErrorScreen message={roomError.error} onBack={() => navigate('/')} />
    )
  if (isAutoJoining && !joined)
    return <LoadingScreen onBack={() => navigate('/')} />
  if (!joined)
    return (
      <JoinModal
        roomId={roomId}
        onJoin={handleJoin}
        inviteStatus={inviteStatus}
        error={joinError}
        pending={joining}
        connected={connected}
        onBack={() => navigate('/')}
      />
    )
  return <ActiveRoom roomId={roomId} />
}

const ActiveRoom = memo(function ActiveRoom({ roomId }: { roomId: string }) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [tab, setTab] = useState<PanelTab>(() =>
    window.matchMedia('(min-width: 768px)').matches ? 'chat' : 'room',
  )
  const [focusShare, setFocusShare] = useState<{ id: string } | null>(null)
  const socket = useAppStore(s => s.socket)
  const openChat = useCallback(() => {
    setSidebarOpen(true)
    setTab('chat')
  }, [])
  useEffect(() => {
    const incoming = () => {
      if (window.matchMedia('(min-width: 768px)').matches) openChat()
    }
    socket?.on('receive_transfer_offer', incoming)
    return () => {
      socket?.off('receive_transfer_offer', incoming)
    }
  }, [socket, openChat])
  const showMessage = useCallback(
    async (id: string) => {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen()
        } catch {
          return toast.error('请先退出全屏查看分享')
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
  const [droppedFile, setDroppedFile] = useState<File | null>(null)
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
  } = useFileHandler(roomId)
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (
          state.media.source?.kind === 'online' &&
          onlineSessionKey(state.media) !== onlineSessionKey(previous.media)
        )
          cancelVerification()
      }),
    [cancelVerification],
  )
  const identity = useAppStore(
    useShallow(s => playbackIdentity(s.media, fileIdentity)),
  )
  const onlineKey = useAppStore(s => onlineSessionKey(s.media))
  const videoUrl = online
    ? online.player === 'native'
      ? online.stream.url
      : null
    : localUrl
  const { followState, triggerResync, streamStatus, retryStream } =
    useVideoSync(videoRef, localUrl, identity)
  const { subtitle, handleUploadSubtitle, removeSubtitle } =
    useSubtitle(identity)
  const receiveFile = useCallback(
    ({ file, identity, release }: ReceivedVideo) => {
      void setVideoFile(file, true, identity, release)
    },
    [setVideoFile],
  )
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
        !document.querySelector('dialog[open]') &&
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
    if (!peers.length) return toast.error('房间里还没有其他成员')
    openChat()
    if (peers.length === 1) p2p.actions.shareFile(fileObject, [peers[0].id])
    else setSharing(true)
  }, [p2p, fileObject, canShare, users, openChat])
  const requestPick = () => {
    if (p2p.actions.hasActive()) setConfirmation('pick')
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
          return toast.error('请在 YouTube 播放器中选择字幕')
        void handleUploadSubtitle(file)
      } else if (
        file.type.startsWith('video/') ||
        VIDEO_EXTENSIONS.some(ext => name.endsWith(ext))
      ) {
        if (online && !isHost) return toast.error('只有房主可以更换在线影片')
        if (p2p.actions.hasActive()) {
          setDroppedFile(file)
          setConfirmation('drop')
        } else void setVideoFile(file)
      } else toast.error('不支持的文件格式')
    },
    [handleUploadSubtitle, setVideoFile, p2p.actions, online, isHost],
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
        <RoomHeader onLeave={requestLeave} />
        <div
          data-mobile-panel={tab}
          className={`room-body relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row ${sidebarOpen ? 'sidebar-open' : ''}`}
        >
          <section className="cinema-main flex min-w-0 flex-col md:flex-1">
            <div className="stage-heading" data-online={!!online}>
              <div className="stage-filename">
                <ControlIcon name="film" />
                <h1 className="truncate" title={online?.title}>
                  {online?.title || fileObject?.name || '候场'}
                </h1>
                {online ? (
                  <small
                    className="max-w-[45%] truncate"
                    title={online.part.label}
                  >
                    {online.provider.name} · {online.part.label}
                  </small>
                ) : (
                  fileObject && <small>{formatFileSize(fileObject.size)}</small>
                )}
              </div>
              <button
                type="button"
                className="tool-icon"
                aria-label={sidebarOpen ? '收起房间侧栏' : '展开房间侧栏'}
                title={sidebarOpen ? '沉浸模式' : '退出沉浸模式'}
                aria-expanded={sidebarOpen}
                onClick={toggleSidebar}
              >
                <ControlIcon name="sidebar" />
              </button>
            </div>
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
              onFileDrop={handleFileDrop}
            />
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
                当前文件分享尚未结束，此操作将取消正在进行的传输。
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
                      void setVideoFile(droppedFile)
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
          {sharing && hostFile && (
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
          <RoomPanel
            tab={tab}
            onTabChange={setTab}
            open={sidebarOpen}
            file={fileObject}
            hasVideo={!!videoUrl || !!online}
            canShare={canShare}
            received={isP2PVideo}
            subtitleName={subtitle?.name ?? null}
            onSubtitle={handleUploadSubtitle}
            onRemoveSubtitle={removeSubtitle}
            onPick={requestPick}
            onShare={share}
            onSave={saveFile}
          />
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
