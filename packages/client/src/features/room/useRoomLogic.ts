import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Failure } from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { getNickname } from '@/utils/storage'
import { invitationToken, roomPath } from './roomLink'

export function useRoomLogic(roomId: string) {
  const navigate = useNavigate()
  const location = useLocation()
  const inviteToken = invitationToken(location.hash)
  const instanceId =
    new URLSearchParams(location.search).get('session') ?? undefined
  const connect = useAppStore(s => s.connect)
  const visitRoom = useAppStore(s => s.visitRoom)
  const requestRoom = useAppStore(s => s.requestRoom)
  const kicked = useAppStore(s => s.kicked)
  const isAutoJoining = useAppStore(s => s.autoJoining)
  const autoError = useAppStore(s => s.autoError)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [rejectedInvite, setRejectedInvite] = useState<string>()
  const [joining, setJoining] = useState(false)
  const error = failure ?? autoError
  const inviteStatus: 'none' | 'pending' | 'invalid' = !inviteToken
    ? 'none'
    : inviteToken === rejectedInvite ||
        autoError?.code === 'invalid_invite' ||
        autoError?.code === 'password_cooldown'
      ? 'invalid'
      : 'pending'

  useEffect(() => {
    connect()
    return visitRoom(roomId, inviteToken, instanceId)
  }, [connect, visitRoom, roomId, inviteToken, instanceId])
  useEffect(() => {
    if (kicked) {
      toast.error(kicked, { duration: 5000 })
      void navigate('/')
    } else if (error?.code === 'session_ended') {
      // Drop the stale URL, including its fragment. Only carry the reason home.
      void navigate('/', { replace: true, state: 'session_ended' })
    }
  }, [kicked, navigate, error])

  const handleJoin = async (username: string, password?: string) => {
    if (joining) return
    setJoining(true)
    const reply = await requestRoom({
      kind: 'join',
      input: {
        roomId,
        ...(instanceId !== undefined && { instanceId }),
        username,
        ...(password !== undefined && { password }),
        ...(password === undefined &&
          inviteStatus === 'pending' &&
          inviteToken && { token: inviteToken }),
      },
    })
    setJoining(false)
    if (!reply.success && reply.code !== 'cancelled') {
      setFailure(reply)
      if (reply.code === 'invalid_invite' || reply.code === 'password_cooldown')
        setRejectedInvite(inviteToken)
    }
  }
  const handleCreate = async () => {
    if (joining) return
    setJoining(true)
    const username = getNickname() || '新用户'
    const reply = await requestRoom({
      kind: 'create',
      input: { username, roomName: username + '的房间' },
    })
    setJoining(false)
    if (reply.success) await navigate(roomPath(reply))
    else if (reply.code !== 'cancelled') toast.error(reply.error)
  }
  return {
    isAutoJoining,
    roomMissing: error?.code === 'room_missing',
    handleJoin,
    handleCreate,
    inviteStatus,
    joinError: error?.error ?? '',
    joining,
  }
}
