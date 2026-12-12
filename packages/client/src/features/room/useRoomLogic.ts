import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAppStore } from '@/stores/useAppStore'
import { getNickname, roomPath } from '@/utils/storage'
import { requestRoom, cancelRoomRequest } from '@/features/room/roomRequests'
import toast from 'react-hot-toast'
import type { Failure } from '@local-party/shared'

export function useRoomLogic(roomId: string) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const expected = params.get('session') ?? undefined
  const sessionId = useAppStore(s =>
    s.roomId === roomId ? s.sessionId : undefined,
  )
  const closed = useAppStore(s => s.closed)
  const inviteToken = params.get('token') || undefined
  const [rejectedInvite, setRejectedInvite] = useState<string>()
  const inviteStatus: 'none' | 'pending' | 'invalid' = !inviteToken
    ? 'none'
    : inviteToken === rejectedInvite
      ? 'invalid'
      : 'pending'
  const socket = useAppStore(s => s.socket)
  const connect = useAppStore(s => s.connect)
  const connected = useAppStore(s => s.connected)
  const currentUser = useAppStore(s => s.currentUser)
  const leaveRoom = useAppStore(s => s.leaveRoom)
  const [roomError, setRoomError] = useState<Failure | null>(null)
  const [joinError, setJoinError] = useState('')
  const [joining, setJoining] = useState(false)
  const [isAutoJoining, setIsAutoJoining] = useState(
    () => !!expected && !!getNickname() && !useAppStore.getState().currentUser,
  )
  const attempted = useRef<string | undefined>(undefined)
  const request = useRef(0)

  useEffect(() => {
    connect()
  }, [connect])
  useEffect(() => {
    if (!socket) return
    const kicked = (reason: string) => {
      request.current++
      toast.error(reason, { duration: 5000 })

      navigate('/')
    }
    socket.on('kicked', kicked)
    const invalidate = () => {
      request.current++
    }
    return () => {
      socket.off('kicked', kicked)
      invalidate()
      cancelRoomRequest()
    }
  }, [socket, navigate])

  const join = useCallback(
    async (username: string, password?: string, auto = false) => {
      const generation = ++request.current
      const reply = await requestRoom({
        kind: 'join',
        input: {
          username,
          roomId,
          sessionId: expected ?? sessionId,
          password,
          token:
            password === undefined && inviteStatus === 'pending'
              ? inviteToken
              : undefined,
        },
      })
      if (generation !== request.current) return
      setIsAutoJoining(false)
      setJoining(false)
      if (reply.success) {
        navigate(
          roomPath({ roomId, sessionId: useAppStore.getState().sessionId }),
          { replace: true },
        )
        return
      }
      if (reply.code === 'session_ended') {
        leaveRoom()
        toast(reply.error)
        navigate('/', { replace: true })
        return
      }
      if (auto) leaveRoom()
      if (reply.code === 'invalid_invite') setRejectedInvite(inviteToken)
      else if (reply.code === 'room_missing') setRoomError(reply)
      else setJoinError(reply.error || '无法加入房间')
    },
    [
      roomId,
      inviteToken,
      inviteStatus,
      leaveRoom,
      expected,
      sessionId,
      navigate,
    ],
  )

  useEffect(() => {
    if (closed) {
      toast(closed, { duration: 6000, id: 'room-closed' })
      navigate('/', { replace: true })
      return
    }
    if (!socket?.id || !connected || attempted.current === socket.id) return
    // Clearing membership on a deliberate exit must not trigger another join.
    if (currentUser?.id === socket.id && currentUser.roomId === roomId) {
      attempted.current = socket.id
      return
    }
    const username = currentUser?.username || getNickname()
    if (!username || (!expected && !sessionId)) return
    attempted.current = socket.id
    queueMicrotask(() => {
      void join(username, undefined, true)
    })
  }, [
    socket,
    connected,
    currentUser,
    roomId,
    join,
    closed,
    navigate,
    expected,
    sessionId,
  ])

  const handleJoin = (name: string, password?: string) => {
    if (joining) return
    setJoinError('')
    setJoining(true)
    void join(name, password)
  }
  const handleCreate = async () => {
    if (joining) return
    setJoining(true)
    const username = getNickname() || '新用户'
    const reply = await requestRoom({
      kind: 'create',
      input: { username, roomName: `${username}的房间` },
    })
    setJoining(false)
    if (reply.success)
      navigate(
        roomPath({
          roomId: reply.roomId,
          sessionId: useAppStore.getState().sessionId,
        }),
      )
    else toast.error(reply.error || '无法创建房间')
  }
  return {
    isAutoJoining,
    roomError,
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError,
    joining,
  }
}
