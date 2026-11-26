import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import type {
  ServerToClientEvents,
  TransferFileInfo,
} from '@local-party/shared/src/types'
import { useAppStore } from '@/stores/useAppStore'
import { createRandomId } from '@/utils/randomId'
import { TransferSession, type TransferView } from './p2p/TransferSession'

export const useP2PManager = (onFileReceived: (file: File) => void) => {
  const socket = useAppStore(state => state.socket)
  const roomId = useAppStore(state => state.roomId)
  const [view, setView] = useState<TransferView | null>(null)
  const active = useRef<TransferSession | null>(null)
  const receivedCallback = useRef(onFileReceived)
  useEffect(() => {
    receivedCallback.current = onFileReceived
  }, [onFileReceived])

  useEffect(() => {
    if (!socket || !roomId) return
    const current = (id: string) =>
      active.current?.view.id === id ? active.current : null
    const offer: ServerToClientEvents['receive_transfer_offer'] = (
      id,
      file,
      peer,
    ) => {
      if (active.current) {
        socket.emit('end_transfer', id, { status: 'rejected' })
        return
      }
      const next: TransferView = {
        id,
        file,
        peer,
        direction: 'receive',
        phase: 'invited',
        bytes: 0,
      }
      active.current = new TransferSession(
        socket,
        next,
        null,
        setView,
        file => receivedCallback.current(file),
        () => {
          active.current = null
        },
      )
      setView(next)
    }
    const accepted: ServerToClientEvents['transfer_accepted'] = id => {
      void current(id)?.startSending()
    }
    const description: ServerToClientEvents['transfer_description'] = (
      id,
      value,
    ) => {
      void current(id)?.applyDescription(value)
    }
    const candidate: ServerToClientEvents['ice_candidate'] = (id, value) => {
      void current(id)?.addCandidate(value)
    }
    const ended: ServerToClientEvents['transfer_ended'] = (id, result) =>
      current(id)?.settle(result)
    const disconnected = () =>
      active.current?.settle({
        status: 'failed',
        reason: '房间连接已断开，请重新分享',
      })
    socket.on('receive_transfer_offer', offer)
    socket.on('transfer_accepted', accepted)
    socket.on('transfer_description', description)
    socket.on('ice_candidate', candidate)
    socket.on('transfer_ended', ended)
    socket.on('disconnect', disconnected)
    return () => {
      socket.off('receive_transfer_offer', offer)
      socket.off('transfer_accepted', accepted)
      socket.off('transfer_description', description)
      socket.off('ice_candidate', candidate)
      socket.off('transfer_ended', ended)
      socket.off('disconnect', disconnected)
      active.current?.requestEnd({ status: 'cancelled' })
      active.current?.settle({ status: 'cancelled' })
    }
  }, [socket, roomId])

  const shareFile = (share: File | null) => {
    if (active.current) return toast.error('请先结束当前传输')
    if (!share?.size) return toast.error('请选择非空的视频文件')
    const { currentUser, hostId, users } = useAppStore.getState()
    if (!socket?.connected || !currentUser) return toast.error('房间尚未连接')
    if (currentUser.id !== hostId) return toast.error('只有房主可以分享视频')
    const peer = users.find(user => user.id !== currentUser.id)
    if (!peer) return toast.error('房间里没有其他用户')
    const file: TransferFileInfo = {
      name: share.name,
      size: share.size,
      type: share.type,
    }
    const next: TransferView = {
      id: createRandomId(),
      file,
      peer: peer.username,
      direction: 'send',
      phase: 'waiting',
      bytes: 0,
    }
    const transfer = new TransferSession(
      socket,
      next,
      share,
      setView,
      file => receivedCallback.current(file),
      () => {
        active.current = null
      },
    )
    active.current = transfer
    setView(next)
    transfer.invite()
  }
  return {
    view,
    actions: {
      shareFile,
      acceptTransfer: () => active.current?.accept(),
      rejectTransfer: () => active.current?.requestEnd({ status: 'rejected' }),
      cancelTransfer: () => active.current?.requestEnd({ status: 'cancelled' }),
      dismiss: () => {
        if (!active.current) setView(null)
      },
    },
  }
}
