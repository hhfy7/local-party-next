import { MAX_TRANSFER_BYTES } from '@local-party/shared'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferResult,
} from '@local-party/shared'
import { roomStore } from '../../state/roomStore'
import { activeTransfers } from '../../state/transferState'
import { appendMessage } from '../../state/chat'

export const endTransferOnLeave = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  roomId: string,
  socketId: string,
) => {
  const transfer = activeTransfers.get(roomId)
  if (
    !transfer ||
    (socketId !== transfer.senderId && socketId !== transfer.receiverId)
  )
    return
  activeTransfers.delete(roomId)
  const peerId =
    socketId === transfer.senderId ? transfer.receiverId : transfer.senderId
  io.to(peerId).emit('transfer_ended', transfer.id, {
    status: 'failed',
    reason: '对方已离开房间，请重新分享',
  })
}

export const registerP2PHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) => {
  const currentSession = (id: string) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    if (!room) return
    const transfer = activeTransfers.get(room.id)
    if (!transfer || transfer.id !== id) return
    const peerId =
      socket.id === transfer.senderId ? transfer.receiverId : transfer.senderId
    if (socket.id !== transfer.senderId && socket.id !== transfer.receiverId)
      return
    return { room, transfer, peerId }
  }

  socket.on('send_transfer_offer', (id, file) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    const receiver = room?.users.find(user => user.id !== socket.id)
    const host = room?.users.find(user => user.id === room.hostId)
    let reason: string | undefined
    if (!room || socket.id !== room.hostId) reason = '只有房主可以分享视频'
    else if (!receiver) reason = '房间里没有其他用户'
    else if (activeTransfers.has(room.id)) reason = '已有文件正在传输'
    else if (
      !file ||
      typeof file.name !== 'string' ||
      !file.name ||
      typeof file.type !== 'string' ||
      !Number.isSafeInteger(file.size) ||
      file.size <= 0 ||
      file.size > MAX_TRANSFER_BYTES ||
      typeof file.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(file.sha256)
    )
      reason = '文件信息无效'
    else if (
      room.media.file?.fileHash !== file.sha256 ||
      room.media.file?.fileSize !== file.size
    )
      reason = '当前视频尚未验证'
    if (reason || !room || !receiver || !host) {
      socket.emit('transfer_ended', id, {
        status: 'failed',
        reason: reason ?? '房间已关闭',
      })
      return
    }
    activeTransfers.set(room.id, {
      id,
      senderId: socket.id,
      receiverId: receiver.id,
      accepted: false,
    })
    io.to(receiver.id).emit('receive_transfer_offer', id, file, host.username)
  })

  socket.on('accept_transfer', id => {
    const session = currentSession(id)
    if (
      !session ||
      socket.id !== session.transfer.receiverId ||
      session.transfer.accepted
    )
      return
    session.transfer.accepted = true
    io.to(session.peerId).emit('transfer_accepted', id)
  })

  socket.on('send_transfer_description', (id, description) => {
    const session = currentSession(id)
    if (!session?.transfer.accepted) return
    const expected =
      socket.id === session.transfer.senderId ? 'offer' : 'answer'
    if (description?.type === expected)
      io.to(session.peerId).emit('transfer_description', id, description)
  })

  socket.on('send_ice_candidate', (id, candidate) => {
    const session = currentSession(id)
    if (session?.transfer.accepted)
      io.to(session.peerId).emit('ice_candidate', id, candidate)
  })

  const finish = (id: string, result: TransferResult) => {
    const session = currentSession(id)
    if (
      !session ||
      !result ||
      !['cancelled', 'rejected', 'completed', 'failed'].includes(result.status)
    )
      return
    if (result.status === 'failed' && typeof result.reason !== 'string') return
    const { room, transfer, peerId } = session
    if (
      result.status === 'completed' &&
      (!transfer.accepted || socket.id !== transfer.receiverId)
    )
      return
    if (
      result.status === 'rejected' &&
      (transfer.accepted || socket.id !== transfer.receiverId)
    )
      return
    activeTransfers.delete(room.id)
    // Both peers observe the first result accepted for this transfer.
    io.to(peerId).emit('transfer_ended', id, result)
    socket.emit('transfer_ended', id, result)
    if (result.status === 'completed') {
      appendMessage(io, room, {
        type: 'system',
        kind: 'transfer',
        content: '视频传输完成',
      })
    }
  }
  socket.on('end_transfer', finish)
}
