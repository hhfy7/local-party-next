import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import {
  getNickname,
  saveNickname,
  saveLastRoom,
  getClientId,
  getRoomSession,
} from '@/utils/storage'
import toast from 'react-hot-toast'

export const useRoomLogic = (roomId?: string) => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const inviteToken = searchParams.get('token') || undefined
  const [rejectedInvite, setRejectedInvite] = useState<string>()
  const inviteStatus = !inviteToken
    ? 'none'
    : inviteToken === rejectedInvite
      ? 'invalid'
      : 'pending'

  const { currentUser, socket, connect, connected, leaveRoom } = useAppStore()

  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [joinError, setJoinError] = useState('')
  const [joining, setJoining] = useState(false)
  // 优化：使用函数式初始化，避免在 effect 中直接设置 state
  const [isAutoJoining, setIsAutoJoining] = useState(() => {
    return !!getNickname() && !useAppStore.getState().currentUser
  })
  const attemptedSocketId = useRef<string | undefined>(undefined)

  // 1. 确保连接
  useEffect(() => {
    connect()
  }, [connect])

  // 2. 核心加入逻辑 (使用 useCallback 优化)
  const requestJoin = useCallback(
    (username: string, password?: string, isAuto = false) => {
      if (!roomId || !socket?.connected) return
      socket.timeout(8000).emit(
        'join_room',
        {
          username,
          roomId,
          clientId: getClientId(),
          password,
          token:
            password === undefined && inviteStatus === 'pending'
              ? inviteToken
              : undefined,
          resumeToken: getRoomSession(roomId),
        },
        (error, res) => {
          setIsAutoJoining(false)
          if (!isAuto) setJoining(false)
          if (error) {
            if (isAuto) leaveRoom()
            setJoinError('连接超时，请重新加入房间')
            return
          }
          if (res.success) {
            const nickname =
              useAppStore.getState().currentUser?.username ?? username
            saveNickname(nickname)
            saveLastRoom(roomId)
            if (!isAuto) toast.success(`欢迎加入, ${username}!`, { icon: '🎉' })
            return
          }
          if (isAuto) leaveRoom()
          if (res.code === 'invalid_invite') setRejectedInvite(inviteToken)
          else if (res.error === '房间不存在') setErrorMsg(res.error)
          else if (!isAuto) setJoinError(res.error || '无法加入房间')
        },
      )
    },
    [socket, roomId, inviteToken, inviteStatus, leaveRoom],
  )
  const handleJoin = (username: string, password?: string) => {
    if (!socket?.connected) {
      setJoinError('正在连接服务器，请稍后再试')
      return
    }
    setJoinError('')
    setJoining(true)
    requestJoin(username, password)
  }

  // 被移出房间后回到首页。
  useEffect(() => {
    if (!socket) return

    const onKicked = (reason: string) => {
      toast.error(reason, { duration: 5000, icon: '🚫' })
      saveLastRoom('') // 清除房间记录防止自动重连
      navigate('/') // 强制跳转回首页
    }

    socket.on('kicked', onKicked)

    return () => {
      socket.off('kicked', onKicked)
    }
  }, [socket, navigate])

  // 同一个房间对每个新连接只自动加入一次。
  useEffect(() => {
    if (
      socket &&
      connected &&
      roomId &&
      (currentUser?.id !== socket.id || currentUser?.roomId !== roomId) &&
      attemptedSocketId.current !== socket.id
    ) {
      const cachedName = currentUser?.username || getNickname()
      if (cachedName) {
        attemptedSocketId.current = socket.id
        console.log('[Auto Join] Attempting with:', cachedName)
        requestJoin(cachedName, undefined, true)
      }
    }
  }, [socket, connected, roomId, currentUser, requestJoin])

  // 3. 核心创建逻辑 (用于重生)
  const handleCreate = useCallback(() => {
    if (!socket) return
    const username = getNickname() || '新用户'

    socket.emit(
      'create_room',
      {
        username,
        roomName: `${username}的房间`,
        clientId: getClientId(),
        password: '',
      },
      (res: { success: boolean; roomId?: string; error?: string }) => {
        if (res.success && res.roomId) {
          saveLastRoom(res.roomId)
          toast.success('新房间已开启', { icon: '✨' })
          navigate(`/room/${res.roomId}`)
          setErrorMsg(null)
        } else {
          toast.error('创建失败: ' + (res.error || '未知错误'))
        }
      },
    )
  }, [socket, navigate])

  return {
    currentUser,
    isAutoJoining,
    errorMsg,
    handleJoin,
    handleCreate,
    navigate,
    inviteStatus,
    joinError,
    joining,
  } as const
}
