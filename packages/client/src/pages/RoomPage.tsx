import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import toast from 'react-hot-toast'
import { showSaveFilePicker } from '@/utils/fileHelpers'
import { matchesRoomVideo } from '@/utils/videoIdentity'

// Hooks
import { useRoomLogic } from '@/hooks/useRoomLogic'
import { useFileHandler } from '@/hooks/useFileHandler'
import { useVideoSync } from '@/hooks/useVideoSync'
import { useP2PManager } from '@/hooks/useP2PManager'
import { useSubtitle } from '@/hooks/useSubtitle'

// Components
import { JoinModal } from '@/components/modals/JoinModal'
import { ClearChatDialog } from '@/components/modals/ClearChatDialog'
import {
  ErrorScreen,
  LoadingScreen,
  RoomNotFoundScreen,
} from '@/components/ui/StatusScreens'

// Room Components
import { P2POverlay } from '@/components/room/P2POverlay'
import { VideoStage } from '@/components/room/VideoStage'
import { DesktopSidebar } from '@/components/room/DesktopSidebar'
import { MobileView } from '@/components/room/MobileView'

export const RoomPage = () => {
  const { roomId: paramRoomId } = useParams<{ roomId: string }>()
  const { search, hash } = useLocation()
  if (paramRoomId && paramRoomId !== paramRoomId.toUpperCase()) {
    return (
      <Navigate
        replace
        to={{ pathname: `/room/${paramRoomId.toUpperCase()}`, search, hash }}
      />
    )
  }
  return <Room key={paramRoomId} paramRoomId={paramRoomId} />
}

const Room = ({ paramRoomId }: { paramRoomId?: string }) => {
  const navigate = useNavigate()

  // UI State
  const [isSidebarOpen, setSidebarOpen] = useState(true)
  const [chatDraft, setChatDraft] = useState('')
  const [showClearChat, setShowClearChat] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  // Mobile UI State
  const [activeTab, setActiveTab] = useState<'chat' | 'users' | 'info'>('chat')

  // 从 Store 获取全局状态
  const {
    currentUser: joinedUser,
    socket,
    connected,
    roomId,
    roomName,
    users,
    hostId,
    lastAction,
    lastActionAt,
    hostFile,
  } = useAppStore()

  const currentUser = joinedUser?.roomId === paramRoomId ? joinedUser : null
  const isHost = !!currentUser && currentUser.id === hostId

  // 房间业务逻辑
  const {
    errorMsg,
    isAutoJoining,
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError,
    joining,
  } = useRoomLogic(paramRoomId)

  // --- File Handler ---
  const {
    cachedFileHandle,
    fileObject,
    fileIdentity,
    isReading,
    isP2PVideo,
    handleInputSelect,
    restoreCachedVideo,
    pickFile,
    videoUrl,
    setVideoFile,
  } = useFileHandler(paramRoomId)

  // --- P2P Manager ---
  // 将 P2P 逻辑完全委托给 useP2PManager
  const receiveFile = useCallback(
    (file: File) => void setVideoFile(file, true),
    [setVideoFile],
  )
  const p2p = useP2PManager(receiveFile)

  const handleDurationChange = useCallback(
    (duration: number) => {
      if (
        !fileIdentity ||
        !Number.isFinite(duration) ||
        !socket?.connected ||
        useAppStore.getState().currentUser?.id !== socket.id
      )
        return
      socket.emit('update_status', { duration, ...fileIdentity })
    },
    [fileIdentity, socket],
  )

  // --- 同步逻辑 ---
  const { handleVideoLoaded, triggerResync, isManualPaused } = useVideoSync(
    socket,
    videoRef,
    lastAction,
    videoUrl,
    isHost,
    lastActionAt,
    fileIdentity,
    handleDurationChange,
  )

  const previousVideoUrl = useRef<string | null>(null)
  const handleMetadata = () => {
    const replaced =
      previousVideoUrl.current !== null && previousVideoUrl.current !== videoUrl
    previousVideoUrl.current = videoUrl
    if (isHost) {
      if (
        !matchesRoomVideo(fileIdentity, hostFile) ||
        fileIdentity?.fileName !== hostFile?.fileName
      )
        return
      if (replaced && socket?.connected) {
        socket.emit('send_sync', { type: 'pause', timestamp: 0 })
        return
      }
    }
    handleVideoLoaded()
  }

  // --- 字幕逻辑 ---
  const { subtitleUrl, subtitleName, handleUploadSubtitle } = useSubtitle()

  // 重入房间时原来的播放器仍在，浏览器不会再次触发 loadedmetadata。
  useEffect(() => {
    const video = videoRef.current
    if (video && video.currentSrc === videoUrl && video.readyState >= 1)
      handleDurationChange(video.duration)
  }, [handleDurationChange, videoUrl, isHost, currentUser?.id])

  // --- 拖拽处理逻辑 ---
  const handleFileDrop = (file: File) => {
    const name = file.name.toLowerCase()

    // 1. 检查是否为字幕文件
    if (name.endsWith('.srt') || name.endsWith('.vtt')) {
      // 只有房主可以上传字幕
      if (!isHost) {
        toast.error('只有房主可以上传字幕')
        return
      }
      handleUploadSubtitle(file)
      return
    }

    // 2. 检查是否为视频文件 (放宽检查，允许浏览器尝试播放)
    const videoExtensions = [
      '.mp4',
      '.mkv',
      '.webm',
      '.mov',
      '.avi',
      '.wmv',
      '.flv',
      '.m4v',
    ]
    if (
      videoExtensions.some(ext => name.endsWith(ext)) ||
      file.type.startsWith('video/')
    ) {
      void setVideoFile(file)
      return
    }

    // 3. 其他文件
    toast.error('不支持的文件格式')
  }

  // --- Render ---

  if (errorMsg === '房间不存在' && paramRoomId) {
    return (
      <RoomNotFoundScreen
        roomId={paramRoomId}
        onBack={() => navigate('/')}
        onCreateNew={handleCreate}
      />
    )
  }

  if (errorMsg)
    return <ErrorScreen message={errorMsg} onBack={() => navigate('/')} />
  if (isAutoJoining) return <LoadingScreen />
  if (!currentUser && paramRoomId)
    return (
      <JoinModal
        roomId={paramRoomId}
        onJoin={(name, password) => handleJoin(name, password)}
        inviteStatus={inviteStatus}
        error={joinError}
        pending={joining}
        connected={connected}
        onBack={() => navigate('/')}
      />
    )

  const requiredVideo =
    !isHost && !matchesRoomVideo(fileIdentity, hostFile)
      ? hostFile?.fileName
      : undefined
  const bgColor = videoUrl && !requiredVideo ? 'bg-gray-900' : 'bg-gray-50'

  return (
    <div
      className={`relative flex h-[100dvh] flex-col overflow-hidden transition-colors duration-150 md:flex-row ${bgColor}`}
    >
      {/* --- Global P2P Components --- */}
      <P2POverlay
        p2p={p2p}
        onRetry={
          isHost && fileObject
            ? () => p2p.actions.shareFile(fileObject)
            : undefined
        }
      />
      {showClearChat && isHost && (
        <ClearChatDialog
          onClose={() => setShowClearChat(false)}
          onConfirm={() => {
            socket?.emit('clear_chat_history')
            setShowClearChat(false)
          }}
        />
      )}

      {/* --- 区域 A: 视频舞台 (Video Stage) --- */}
      <VideoStage
        ref={videoRef}
        videoUrl={videoUrl}
        requiredVideo={requiredVideo}
        isReading={isReading}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setSidebarOpen(!isSidebarOpen)}
        isManualPaused={isManualPaused}
        triggerResync={triggerResync}
        cachedFileHandle={cachedFileHandle}
        onRestore={restoreCachedVideo}
        onPick={pickFile}
        handleVideoLoaded={handleMetadata}
        handleDurationChange={handleDurationChange}
        subtitleUrl={subtitleUrl}
        onFileDrop={handleFileDrop}
      />

      {/* --- 区域 B: 功能面板 (Content Panel) --- */}
      <MobileView
        activeTab={activeTab}
        onTabChange={setActiveTab}
        users={users}
        currentUser={currentUser}
        hostId={hostId}
        isHost={isHost}
        roomId={roomId || ''}
        roomName={roomName}
        chatDraft={chatDraft}
        onChatDraftChange={setChatDraft}
        onClearChat={() => setShowClearChat(true)}
        onUploadSubtitle={handleUploadSubtitle}
        subtitleName={subtitleName}
        fileObject={fileObject}
        videoUrl={videoUrl}
        p2p={p2p}
        isP2PVideo={isP2PVideo}
        pickFile={pickFile}
        showSaveFilePicker={showSaveFilePicker}
      />

      <DesktopSidebar
        isSidebarOpen={isSidebarOpen}
        roomId={roomId || ''}
        roomName={roomName}
        chatDraft={chatDraft}
        onChatDraftChange={setChatDraft}
        onClearChat={() => setShowClearChat(true)}
        currentUser={currentUser}
        users={users}
        hostId={hostId}
        isHost={isHost}
        fileObject={fileObject}
        videoUrl={videoUrl}
        p2p={p2p}
        isP2PVideo={isP2PVideo}
        pickFile={pickFile}
        showSaveFilePicker={showSaveFilePicker}
        onUploadSubtitle={handleUploadSubtitle}
        subtitleName={subtitleName}
      />

      {/* Global Hidden Input for iPad/Fallback File Selection */}
      <input
        id="hidden-file-input"
        type="file"
        accept="video/*"
        onChange={handleInputSelect}
        className="hidden"
      />
    </div>
  )
}
