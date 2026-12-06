import { useCallback, useEffect, useRef, useState, memo } from 'react'
import { Navigate, useLocation, useParams, useNavigate } from 'react-router'
import { ROOM_CAPACITY } from '@local-party/shared'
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
import { SharePicker } from '@/features/transfer/SharePicker'
import { P2POverlay } from '@/features/transfer/P2POverlay'
import { VideoStage } from '@/features/player/VideoStage'
import { RoomHeader } from '@/features/room/RoomHeader'
import { Button, StatusBadge } from '@/components/ui/CinemaUI'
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
  const hostFile = useAppStore(s => s.media.file)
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
  const p2p = useP2PManager(receiveFile, videoUrl, getGeneration)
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
        if (p2p.actions.hasActive()) {
          setDroppedFile(file)
          setConfirmation('drop')
        } else void setVideoFile(file)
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
      ref={layoutRef}
      className="room-layout bg-page relative flex h-[100dvh] flex-col overflow-hidden"
    >
      <RoomHeader onLeave={requestLeave} />
      <div
        className={`room-body relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row ${sidebarOpen ? 'sidebar-open' : ''}`}
      >
        <section className="cinema-main flex min-w-0 flex-col md:flex-1">
          <div className="stage-heading">
            <div>
              <p className="cinema-eyebrow">PRIVATE SCREENING</p>
              <h1 className="truncate font-semibold">
                {fileObject?.name || '放映舞台'}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {' '}
              <StatusBadge tone={canShare ? 'ready' : 'attention'}>
                {canShare ? '影片已验证' : isReading ? '正在验证' : '等待选片'}
              </StatusBadge>
              <Button
                variant="secondary"
                className="immersion-button"
                aria-label={sidebarOpen ? '收起房间侧栏' : '展开房间侧栏'}
                aria-expanded={sidebarOpen}
                onClick={toggleSidebar}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                {sidebarOpen ? '沉浸模式' : '退出沉浸'}
              </Button>
            </div>
          </div>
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
            followState={followState}
            triggerResync={triggerResync}
            cachedFileHandle={cachedFileHandle}
            onRestore={restoreCachedVideo}
            onPick={requestPick}
            subtitle={subtitle}
            onFileDrop={handleFileDrop}
          />
          <div className="room-status-strip">
            <div className="status-strip-text">
              <span
                className="status-dot"
                style={{
                  color: canShare ? 'var(--ready)' : 'var(--attention)',
                }}
              />
              <div>
                <strong>
                  {!hostFile
                    ? '等待房主选择影片'
                    : followState === 'local'
                      ? '本地观看'
                      : followState === 'blocked'
                        ? '等待手动播放'
                        : followState === 'offline'
                          ? '连接中断'
                          : followState === 'waiting'
                            ? '缓冲等待'
                            : canShare
                              ? '同步就绪'
                              : '等待匹配影片'}
                </strong>
                <small>
                  {hostFile
                    ? '原始画质 · 文件身份验证'
                    : '影片不会上传至服务器'}
                </small>
              </div>
            </div>
            <div className="ready-avatars" aria-label="影片匹配人数">
              {users.slice(0, ROOM_CAPACITY).map(user => (
                <span
                  key={user.clientId}
                  title={user.username}
                  data-ready={
                    !!hostFile &&
                    user.fileHash === hostFile.fileHash &&
                    user.fileSize === hostFile.fileSize
                  }
                >
                  {user.username.slice(0, 1)}
                </span>
              ))}
              <b>
                {
                  users.filter(
                    user =>
                      hostFile &&
                      user.fileHash === hostFile.fileHash &&
                      user.fileSize === hostFile.fileSize,
                  ).length
                }
                /{users.length} 就绪
              </b>
            </div>
          </div>
          <div className="stage-footer">
            <span>
              {fileObject
                ? formatFileSize(fileObject.size) + ' · 本地文件'
                : '安全直连 · 原始画质'}
            </span>
            {fileObject && (
              <div className="flex gap-2">
                <Button onClick={requestPick}>换片</Button>
                {isHost && (
                  <Button
                    variant="primary"
                    disabled={!canShare}
                    onClick={share}
                  >
                    分享影片
                  </Button>
                )}
              </div>
            )}
          </div>
        </section>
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
        />
      </div>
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
