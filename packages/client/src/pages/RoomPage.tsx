import { useCallback, useRef, useState, memo } from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { Dialog } from '@/components/ui/Dialog'
import { formatFileSize } from '@/utils/fileHelpers'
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
  const [confirmation, setConfirmation] = useState<'leave' | 'pick' | null>(
    null,
  )
  const [sharing, setSharing] = useState(false)
  const navigate = useNavigate()
  const users = useAppStore(s => s.users)
  const leave = useAppStore(s => s.leaveRoom)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hostFile = useAppStore(s => s.media.file)
  const isHost = useAppStore(
    s => !!s.currentUser && s.currentUser.id === s.hostId,
  )
  const {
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
    videoUrl,
    setVideoFile,
  } = useFileHandler(roomId)
  const { followState, triggerResync } = useVideoSync(
    videoRef,
    videoUrl,
    fileIdentity,
  )
  const { subtitle, handleUploadSubtitle, removeSubtitle } =
    useSubtitle(fileIdentity)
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
    if (!canShare || !fileObject) return
    if (users.length <= 2) p2p.actions.shareFile(fileObject)
    else setSharing(true)
  }, [p2p, fileObject, canShare, users.length])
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
      if (name.endsWith('.srt') || name.endsWith('.vtt')) {
        void handleUploadSubtitle(file)
      } else if (
        file.type.startsWith('video/') ||
        VIDEO_EXTENSIONS.some(ext => name.endsWith(ext))
      ) {
        if (
          p2p.actions.hasActive() &&
          !window.confirm('更换影片将取消当前文件分享，继续？')
        )
          return
        void setVideoFile(file)
      } else toast.error('不支持的文件格式')
    },
    [handleUploadSubtitle, setVideoFile, p2p.actions],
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
      className={`room-layout relative flex h-[100dvh] flex-col overflow-hidden md:flex-row ${sidebarOpen ? 'md:pr-80' : ''} ${videoUrl && !requiredVideo ? 'bg-gray-900' : 'bg-gray-50'}`}
    >
      <VideoStage
        ref={videoRef}
        videoUrl={videoUrl}
        requiredVideo={requiredVideo}
        isReading={isReading}
        verificationText={
          fileObject
            ? formatFileSize(verifiedBytes) +
              ' / ' +
              formatFileSize(fileObject.size)
            : ''
        }
        onCancelVerification={cancelVerification}
        verificationFailed={verificationFailed}
        isSidebarOpen={sidebarOpen}
        onToggleSidebar={toggleSidebar}
        followState={followState}
        triggerResync={triggerResync}
        cachedFileHandle={cachedFileHandle}
        onRestore={restoreCachedVideo}
        onPick={requestPick}
        subtitle={subtitle}
        onFileDrop={handleFileDrop}
      />
      <P2POverlay
        p2p={p2p}
        onRetry={
          isHost && canShare
            ? peerId => {
                if (fileObject)
                  p2p.actions.shareFile(
                    fileObject,
                    peerId ? [peerId] : undefined,
                  )
              }
            : undefined
        }
      />
      {confirmation && (
        <Dialog
          title={confirmation === 'leave' ? '离开放映室？' : '更换影片？'}
          onCancel={() => setConfirmation(null)}
        >
          <p className="mb-4">
            当前文件分享尚未结束，此操作将取消正在进行的传输。
          </p>
          <div className="flex gap-2">
            <button
              className="rounded-xl border px-4 py-2"
              onClick={() => setConfirmation(null)}
            >
              返回
            </button>
            <button
              className="rounded-xl bg-indigo-600 px-4 py-2 text-white"
              onClick={() => {
                if (confirmation === 'leave') {
                  leave()
                  navigate('/')
                } else void pickFile()
                setConfirmation(null)
              }}
            >
              确认{confirmation === 'leave' ? '离开' : '更换'}
            </button>
          </div>
        </Dialog>
      )}
      {sharing && (
        <Dialog title="分享影片" onCancel={() => setSharing(false)}>
          <p className="mb-3 text-sm text-gray-600">
            选择接收成员。已匹配影片的成员无需重复接收。
          </p>
          <div className="grid gap-2">
            {users
              .filter(user => user.id !== useAppStore.getState().hostId)
              .map(user => {
                const matched =
                  user.fileHash === hostFile?.fileHash &&
                  user.fileSize === hostFile?.fileSize
                return (
                  <button
                    key={user.clientId}
                    disabled={matched}
                    className="rounded-xl border p-3 text-left disabled:opacity-60"
                    onClick={() => {
                      p2p.actions.shareFile(fileObject, [user.id])
                      setSharing(false)
                    }}
                  >
                    {user.username} · {matched ? '已匹配' : '邀请接收'}
                  </button>
                )
              })}
          </div>
          <button
            className="mt-4 w-full rounded-xl bg-indigo-600 px-4 py-3 text-white"
            onClick={() => {
              p2p.actions.shareFile(fileObject)
              setSharing(false)
            }}
          >
            分享给所有未就绪成员
          </button>
        </Dialog>
      )}
      <RoomPanel
        open={sidebarOpen}
        file={fileObject}
        hasVideo={!!videoUrl}
        canShare={canShare}
        received={isP2PVideo}
        subtitleName={subtitle?.name ?? null}
        onSubtitle={handleUploadSubtitle}
        onRemoveSubtitle={removeSubtitle}
        onPick={requestPick}
        onShare={share}
        onSave={saveFile}
        onLeave={requestLeave}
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
