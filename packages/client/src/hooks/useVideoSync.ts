import { RefObject, useCallback, useEffect, useRef, useState } from 'react'
import type {
  SyncAction,
  HeartbeatPayload,
  PlaybackStatus,
  FileIdentity,
} from '@local-party/shared/src/types'
import { Socket } from 'socket.io-client'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { matchesRoomVideo } from '@/utils/videoIdentity'
import {
  HEARTBEAT_INTERVAL,
  TIME_SYNC_TOLERANCE,
  REMOTE_ACTION_LOCK_DURATION,
  PAUSE_DEBOUNCE_DELAY,
  SEEK_DEBOUNCE_DELAY,
  SYNC_THRESHOLD_SECONDS,
  REMOTE_ACTION_UNLOCK_DELAY,
  INITIAL_SYNC_DELAY,
  STATUS_CHECK_INTERVAL,
} from '@/utils/timingConstants'

export const useVideoSync = (
  socket: Socket | null,
  videoRef: RefObject<HTMLVideoElement | null>,
  lastAction: PlaybackStatus | null,
  videoUrl: string | null,
  isHost: boolean,
  lastActionAt: number,
  fileIdentity: FileIdentity | null = null,
  publishVideo?: (duration: number) => void,
) => {
  const isRemoteAction = useRef(false)
  const hasSyncedInitialState = useRef(false)
  const pauseDebounceTimer = useRef<number | null>(null)
  const seekDebounceTimer = useRef<number | null>(null)
  const isSeekingRef = useRef(false)

  const [isManualPaused, setIsManualPaused] = useState(false)
  const hostFile = useAppStore(state => state.hostFile)
  const canFollowRoom = matchesRoomVideo(fileIdentity, hostFile)

  // 定期检测是否处于“主动掉队”状态 (房主 Play，我 Pause)
  useEffect(() => {
    const videoEl = videoRef.current
    if (!videoEl || isHost || !canFollowRoom) return

    const checkStatus = () => {
      // 房主在放，我停了 -> 显示追赶按钮
      const isRoomPlaying = lastAction?.type === 'play'
      const isLocalPaused = videoEl.paused
      setIsManualPaused(isRoomPlaying && isLocalPaused)
    }

    const timer = setInterval(checkStatus, STATUS_CHECK_INTERVAL)
    videoEl.addEventListener('pause', checkStatus)
    videoEl.addEventListener('play', checkStatus)

    return () => {
      clearInterval(timer)
      videoEl.removeEventListener('pause', checkStatus)
      videoEl.removeEventListener('play', checkStatus)
    }
  }, [lastAction, isHost, videoRef, videoUrl, canFollowRoom])

  // 当视频文件变化时，重置初始同步状态
  useEffect(() => {
    hasSyncedInitialState.current = false
  }, [videoUrl])

  // --- 1. [Host] 房主心跳发送器 ---
  useEffect(() => {
    if (!socket || !isHost || !videoUrl) return

    const sendHeartbeat = () => {
      const video = videoRef.current
      if (!socket.connected || !video || video.paused) return // 暂停时不发心跳，节省流量

      const payload: HeartbeatPayload = {
        timestamp: video.currentTime,
        paused: video.paused,
      }
      socket.emit('send_heartbeat', payload)
    }

    // 每 5 秒发送一次心跳
    const timer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL)
    return () => clearInterval(timer)
  }, [socket, isHost, videoUrl, videoRef])

  const playForSync = useCallback((video: HTMLVideoElement) => {
    return video.play().then(
      () => {
        setIsManualPaused(false)
        return true
      },
      (err: Error) => {
        if (err.name === 'NotAllowedError') setIsManualPaused(true)
        else console.warn('Play failed:', err)
        return false
      },
    )
  }, [])

  const applyRoomStatus = useCallback(
    (status: PlaybackStatus, observedAt: number, restoringHost = false) => {
      const video = videoRef.current
      if (!video) return
      isRemoteAction.current = true
      const elapsed =
        status.type === 'play' ? (Date.now() - observedAt) / 1000 : 0
      const target = status.timestamp + Math.max(elapsed, 0)
      video.currentTime = Number.isFinite(video.duration)
        ? Math.min(target, video.duration)
        : target
      if (status.type === 'play') {
        void playForSync(video).then(playing => {
          if (
            restoringHost &&
            socket?.connected &&
            videoRef.current === video
          ) {
            socket.emit('send_sync', {
              type: playing ? 'play' : 'pause',
              timestamp: video.currentTime,
            })
          }
        })
      } else video.pause()
      setTimeout(() => {
        isRemoteAction.current = false
      }, INITIAL_SYNC_DELAY)
    },
    [videoRef, playForSync, socket],
  )

  // --- 2. [Guest] 监听心跳与同步指令 ---
  useEffect(() => {
    if (!socket) return

    // 处理常规指令 (Play/Pause/Seek)
    const handleReceiveSync = (action: SyncAction) => {
      const video = videoRef.current
      if (
        !video ||
        !matchesRoomVideo(fileIdentity, useAppStore.getState().hostFile)
      )
        return

      isRemoteAction.current = true

      // 时间同步
      if (
        Math.abs(video.currentTime - action.timestamp) > TIME_SYNC_TOLERANCE
      ) {
        video.currentTime = action.timestamp
      }

      // 状态同步
      if (
        action.type === 'play' ||
        (action.type === 'seek' && !action.paused)
      ) {
        void playForSync(video)
      } else {
        video.pause()
      }

      setTimeout(() => {
        isRemoteAction.current = false
      }, REMOTE_ACTION_LOCK_DURATION)
    }

    // 处理心跳 (自动微调)
    const handleHeartbeat = (payload: HeartbeatPayload) => {
      const video = videoRef.current
      if (
        !video ||
        isHost ||
        !matchesRoomVideo(fileIdentity, useAppStore.getState().hostFile)
      )
        return

      // 策略：如果我暂停了，说明我可能在手动操作，忽略自动同步
      if (video.paused) return

      // 如果我也在播放，计算误差
      const diff = Math.abs(video.currentTime - payload.timestamp)

      // 误差 > 阈值 -> 强制拉回
      if (diff > SYNC_THRESHOLD_SECONDS) {
        console.log(
          `[AutoSync] Diff: ${diff.toFixed(2)}s. Syncing to ${payload.timestamp}`,
        )
        isRemoteAction.current = true
        video.currentTime = payload.timestamp

        // 绿色 Toast 提示
        toast.success('已自动同步房主进度', {
          id: 'auto-sync',
          duration: 2000,
          style: {
            background: '#ecfdf5', // green-50
            color: '#047857', // green-700
            border: '1px solid #a7f3d0', // green-200
            fontSize: '12px',
            fontWeight: 'bold',
          },
          icon: '🔄',
        })

        setTimeout(() => {
          isRemoteAction.current = false
        }, REMOTE_ACTION_UNLOCK_DELAY)
      }
    }

    const publishHostStatus = (hostId: string) => {
      const video = videoRef.current
      if (socket.id === hostId && video && video.readyState >= 1) {
        publishVideo?.(video.duration)
        socket.emit('send_sync', {
          type: video.paused ? 'pause' : 'play',
          timestamp: video.currentTime,
        })
      }
    }
    const handleRejoin = ({
      hostId,
      currentStatus,
      hostFile,
    }: {
      hostId: string
      currentStatus?: PlaybackStatus
      hostFile?: FileIdentity
    }) => {
      const video = videoRef.current
      if (!video || video.readyState < 1) return
      if (socket.id === hostId) publishHostStatus(hostId)
      else if (!matchesRoomVideo(fileIdentity, hostFile ?? null)) video.pause()
      else if (currentStatus) applyRoomStatus(currentStatus, Date.now())
    }
    const handleHostVideoChange = (file: FileIdentity | null) => {
      const video = videoRef.current
      if (!file || !video || socket.id === useAppStore.getState().hostId) return
      video.pause()
      if (video.readyState >= 1 && matchesRoomVideo(fileIdentity, file))
        video.currentTime = 0
    }
    socket.on('host_updated', publishHostStatus)
    socket.on('room_joined', handleRejoin)
    socket.on('host_video_changed', handleHostVideoChange)
    socket.on('receive_sync', handleReceiveSync)
    socket.on('receive_heartbeat', handleHeartbeat)

    return () => {
      socket.off('host_updated', publishHostStatus)
      socket.off('room_joined', handleRejoin)
      socket.off('host_video_changed', handleHostVideoChange)
      socket.off('receive_sync', handleReceiveSync)
      socket.off('receive_heartbeat', handleHeartbeat)
    }
  }, [
    socket,
    videoRef,
    isHost,
    applyRoomStatus,
    playForSync,
    fileIdentity,
    publishVideo,
  ])

  // --- 3. 初始同步 (Handle Refresh/Join) ---
  const handleVideoLoaded = () => {
    const video = videoRef.current
    if (
      !video ||
      !lastAction ||
      !canFollowRoom ||
      hasSyncedInitialState.current
    )
      return

    hasSyncedInitialState.current = true
    applyRoomStatus(lastAction, lastActionAt, isHost)
  }

  // --- 4. 发送指令 (Client -> Server) ---
  const sendSync = useCallback(
    (type: SyncAction['type']) => {
      const video = videoRef.current
      if (!video || !socket?.connected || isRemoteAction.current) return

      // 成员的操作只影响自己的播放器。
      if (!isHost) return

      if (isSeekingRef.current && type !== 'seek') return

      const action: SyncAction =
        type === 'seek'
          ? { type, timestamp: video.currentTime, paused: video.paused }
          : { type, timestamp: video.currentTime }
      socket.emit('send_sync', action)
    },
    [socket, videoRef, isHost],
  )

  // 手动追赶 (保留给暂停状态的用户用)
  const triggerResync = useCallback(() => {
    if (isHost && videoRef.current) {
      isRemoteAction.current = false
      void playForSync(videoRef.current)
    } else if (lastAction && canFollowRoom) {
      applyRoomStatus(lastAction, lastActionAt)
    }
  }, [
    isHost,
    videoRef,
    playForSync,
    lastAction,
    lastActionAt,
    applyRoomStatus,
    canFollowRoom,
  ])

  // --- 5. DOM 监听 ---
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const onSeeking = () => {
      isSeekingRef.current = true
      // 如果触发了 seeking，说明之前的 pause 是由拖动进度条引起的，取消发送 pause 消息
      if (pauseDebounceTimer.current) {
        clearTimeout(pauseDebounceTimer.current)
        pauseDebounceTimer.current = null
      }
    }

    const onPlay = () => {
      // 播放时也清除可能的暂停防抖
      if (pauseDebounceTimer.current) {
        clearTimeout(pauseDebounceTimer.current)
        pauseDebounceTimer.current = null
      }
      sendSync('play')
    }

    const onPause = () => {
      // 防抖：延迟发送 pause，如果后续紧接着 seeking，则取消发送
      if (pauseDebounceTimer.current) clearTimeout(pauseDebounceTimer.current)

      pauseDebounceTimer.current = window.setTimeout(() => {
        // 再次检查 seeking 状态（双重保险）
        if (!isSeekingRef.current) {
          sendSync('pause')
        }
        pauseDebounceTimer.current = null
      }, PAUSE_DEBOUNCE_DELAY)
    }

    const onSeekedWithDebounce = () => {
      isSeekingRef.current = false
      if (seekDebounceTimer.current) clearTimeout(seekDebounceTimer.current)
      seekDebounceTimer.current = window.setTimeout(() => {
        sendSync('seek')
      }, SEEK_DEBOUNCE_DELAY)
    }

    video.addEventListener('seeking', onSeeking)
    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('seeked', onSeekedWithDebounce)

    return () => {
      video.removeEventListener('seeking', onSeeking)
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('seeked', onSeekedWithDebounce)
      if (pauseDebounceTimer.current) clearTimeout(pauseDebounceTimer.current)
      if (seekDebounceTimer.current) clearTimeout(seekDebounceTimer.current)
    }
  }, [videoUrl, sendSync, videoRef])

  return {
    handleVideoLoaded,
    triggerResync,
    isManualPaused: canFollowRoom && isManualPaused,
  }
}
