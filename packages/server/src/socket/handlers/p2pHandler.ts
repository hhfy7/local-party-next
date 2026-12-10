import { MAX_TRANSFER_BYTES } from '@local-party/shared'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferResult,
} from '@local-party/shared'
import { roomStore } from '../../state/roomStore'
import {
  activeTransfers,
  finishTransfer,
  promoteTransfers,
  enqueueTransfer,
} from '../../state/transferState'
import { snapshotMedia } from '../../state/media'
import { appendMessage } from '../../state/chat'

export const registerP2PHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) => {
  const currentSession = (id: string) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    if (!room) return
    const transfer = activeTransfers.get(id)
    if (
      !transfer ||
      transfer.roomId !== room.id ||
      transfer.revision !== room.media.revision ||
      transfer.senderId !== room.hostId
    )
      return
    const peerId =
      socket.id === transfer.senderId ? transfer.receiverId : transfer.senderId
    if (socket.id !== transfer.senderId && socket.id !== transfer.receiverId)
      return
    return { room, transfer, peerId }
  }

  socket.on('send_transfer_offer', (id, file, receiverId, revision) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    const receiver = room?.users.find(
      user => user.id === receiverId && user.id !== socket.id,
    )
    const host = room?.users.find(user => user.id === room.hostId)
    let reason: string | undefined
    if (!room || socket.id !== room.hostId) reason = '只有房主可以分享视频'
    else if (!receiver) reason = '房间里没有其他用户'
    else if (revision !== room.media.revision) reason = '影片已更换'
    else if (
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      activeTransfers.has(id) ||
      room.messages.some(
        item => item.type === 'share' && item.transferId === id,
      ) ||
      [...activeTransfers.values()].some(
        session =>
          session.roomId === room.id && session.receiverId === receiverId,
      )
    )
      reason = '该成员已有文件分享'
    else if (
      !file ||
      typeof file.name !== 'string' ||
      !file.name ||
      file.name.length > 255 ||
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
    else if (
      receiver.fileHash === file.sha256 &&
      receiver.fileSize === file.size
    )
      reason = '该成员已匹配影片'
    if (reason || !room || !receiver || !host) {
      socket.emit('transfer_ended', id, {
        status: 'failed',
        reason: reason ?? '房间已关闭',
      })
      return
    }
    activeTransfers.set(id, {
      roomId: room.id,
      revision,
      id,
      senderId: socket.id,
      receiverId: receiver.id,
      phase: 'invited',
    })
    appendMessage(io, room, {
      type: 'share',
      transferId: id,
      sender: host.username,
      recipient: receiver.username,
      recipientClientId: receiver.clientId,
      content: file.name,
      size: file.size,
      revision,
      position: snapshotMedia(room).playback?.timestamp ?? 0,
      state: { status: 'offered' },
    })
    io.to(receiver.id).emit('receive_transfer_offer', id, file, revision)
  })

  socket.on('accept_transfer', id => {
    const session = currentSession(id)
    if (
      !session ||
      socket.id !== session.transfer.receiverId ||
      session.transfer.phase !== 'invited'
    )
      return
    enqueueTransfer(io, session.transfer)
    io.to(session.peerId).emit('transfer_queued', id)
    socket.emit('transfer_queued', id)
    promoteTransfers(io, session.room.id)
  })

  socket.on('send_transfer_description', (id, description) => {
    const session = currentSession(id)
    if (session?.transfer.phase !== 'active') return
    const expected =
      socket.id === session.transfer.senderId ? 'offer' : 'answer'
    if (description?.type === expected)
      io.to(session.peerId).emit('transfer_description', id, description)
  })

  socket.on('send_ice_candidate', (id, candidate) => {
    const session = currentSession(id)
    if (session?.transfer.phase === 'active')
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
    const { transfer } = session
    if (
      result.status === 'completed' &&
      (transfer.phase !== 'active' || socket.id !== transfer.receiverId)
    )
      return
    if (
      result.status === 'rejected' &&
      (transfer.phase !== 'invited' || socket.id !== transfer.receiverId)
    )
      return
    finishTransfer(io, transfer, result)
  }
  socket.on('end_transfer', finish)
}
