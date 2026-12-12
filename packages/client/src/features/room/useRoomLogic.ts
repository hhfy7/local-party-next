import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Failure } from '@local-party/shared'
import toast from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { getNickname } from '@/utils/storage'
import { invitationToken } from './roomLink'

export function useRoomLogic(roomId: string) {
  const navigate = useNavigate()
  const inviteToken = invitationToken(useLocation().hash)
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
    : inviteToken === rejectedInvite || autoError?.code === 'invalid_invite'
      ? 'invalid'
      : 'pending'

  useEffect(() => {
    connect()
    return visitRoom(roomId, inviteToken)
  }, [connect, visitRoom, roomId, inviteToken])
  useEffect(() => {
    if (!kicked) return
    toast.error(kicked, { duration: 5000 })
    navigate('/')
  }, [kicked, navigate])

  const handleJoin = async (username: string, password?: string) => {
    if (joining) return
    setJoining(true)
    const reply = await requestRoom({
      kind: 'join',
      input: {
        roomId,
        username,
        password,
        token:
          password === undefined && inviteStatus === 'pending'
            ? inviteToken
            : undefined,
      },
    })
    setJoining(false)
    if (!reply.success && reply.code !== 'cancelled') {
      setFailure(reply)
      if (reply.code === 'invalid_invite') setRejectedInvite(inviteToken)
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
    if (reply.success) navigate('/room/' + reply.roomId)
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
