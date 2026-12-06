import { useCallback, useRef, useState, memo } from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { showSaveFilePicker } from '@/utils/fileHelpers'
import { matchesRoomVideo } from '@/features/player/videoIdentity'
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
import { P2POverlay } from '@/features/transfer/P2POverlay'
import { VideoStage } from '@/features/player/VideoStage'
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
    errorMsg,
    isAutoJoining,
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError,
    joining,
  } = useRoomLogic(roomId)
  if (errorMsg === '房间不存在')
    return (
      <RoomNotFoundScreen
        roomId={roomId}
        onBack={() => navigate('/')}
        onCreateNew={handleCreate}
        pending={joining}
      />
    )
  if (errorMsg)
    return <ErrorScreen message={errorMsg} onBack={() => navigate('/')} />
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
  const videoRef = useRef<HTMLVideoElement>(null)
  const hostFile = useAppStore(s => s.media.file)
  const isHost = useAppStore(
    s => !!s.currentUser && s.currentUser.id === s.hostId,
  )
  const {
    cachedFileHandle,
    fileObject,
    fileIdentity,
    isReading,
    verificationFailed,
    isP2PVideo,
    handleInputSelect,
    restoreCachedVideo,
    pickFile,
    videoUrl,
    setVideoFile,
  } = useFileHandler(roomId)
  const { isManualPaused, triggerResync } = useVideoSync(
    videoRef,
    videoUrl,
    fileIdentity,
  )
  const { subtitle, handleUploadSubtitle } = useSubtitle(fileIdentity)
  const receiveFile = useCallback(
    ({ file, identity, release }: ReceivedVideo) => {
      void setVideoFile(file, true, identity, release)
    },
    [setVideoFile],
  )
  const p2p = useP2PManager(receiveFile, videoUrl)
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), [])
  const canShare = !!fileIdentity && matchesRoomVideo(fileIdentity, hostFile)
  const share = useCallback(() => {
    if (canShare && fileObject) p2p.actions.shareFile(fileObject)
  }, [p2p, fileObject, canShare])
  const handleFileDrop = useCallback(
    (file: File) => {
      const name = file.name.toLowerCase()
      if (name.endsWith('.srt') || name.endsWith('.vtt')) {
        void handleUploadSubtitle(file)
      } else if (
        file.type.startsWith('video/') ||
        VIDEO_EXTENSIONS.some(ext => name.endsWith(ext))
      ) {
        void setVideoFile(file)
      } else toast.error('不支持的文件格式')
    },
    [handleUploadSubtitle, setVideoFile],
  )

  const requiredVideo =
    !isHost &&
    !isReading &&
    hostFile &&
    !matchesRoomVideo(fileIdentity, hostFile)
      ? hostFile.fileName
      : undefined
  return (
    <main
      className={`relative flex h-[100dvh] flex-col overflow-hidden md:flex-row ${sidebarOpen ? 'md:pr-80' : ''} ${videoUrl && !requiredVideo ? 'bg-gray-900' : 'bg-gray-50'}`}
    >
      <VideoStage
        ref={videoRef}
        videoUrl={videoUrl}
        requiredVideo={requiredVideo}
        isReading={isReading}
        verificationFailed={verificationFailed}
        isSidebarOpen={sidebarOpen}
        onToggleSidebar={toggleSidebar}
        isManualPaused={isManualPaused}
        triggerResync={triggerResync}
        cachedFileHandle={cachedFileHandle}
        onRestore={restoreCachedVideo}
        onPick={pickFile}
        subtitle={subtitle}
        onFileDrop={handleFileDrop}
      />
      <P2POverlay p2p={p2p} onRetry={isHost && canShare ? share : undefined} />
      <RoomPanel
        open={sidebarOpen}
        file={fileObject}
        hasVideo={!!videoUrl}
        canShare={canShare}
        received={isP2PVideo}
        subtitleName={subtitle?.name ?? null}
        onSubtitle={handleUploadSubtitle}
        onPick={pickFile}
        onShare={share}
        onSave={showSaveFilePicker}
      />
      <input
        id="hidden-file-input"
        type="file"
        accept="video/*"
        onChange={handleInputSelect}
        className="hidden"
      />
    </main>
  )
})
