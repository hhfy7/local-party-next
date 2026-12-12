import { screening } from '../admin/screening'
import {
  MAX_PARALLEL_TRANSFERS,
  TRANSFER_OFFER_TIMEOUT,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type TransferResult,
  type ShareMessage,
} from '@local-party/shared'
import type { Server } from 'socket.io'

import { roomStore } from './roomStore'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
interface Transfer {
  id: string
  roomId: string
  revision: number
  senderId: string
  receiverId: string
  phase: 'invited' | 'queued' | 'active'
  queueOrder?: number
  invitationTimer?: ReturnType<typeof setTimeout>
}
export const activeTransfers = new Map<string, Transfer>()
let queueSequence = 0
function publishState(
  io: RoomServer,
  transfer: Transfer,
  state: ShareMessage['state'],
) {
  const room = roomStore.getRoom(transfer.roomId)
  const message = room?.messages.find(
    (item): item is ShareMessage =>
      item.type === 'share' && item.transferId === transfer.id,
  )
  if (!message) return
  message.state = state
  io.to(transfer.roomId).emit('receive_message', message)
}

export function inviteTransfer(io: RoomServer, transfer: Transfer) {
  activeTransfers.set(transfer.id, transfer)
  transfer.invitationTimer = setTimeout(() => {
    finishTransfer(io, transfer, { status: 'failed', reason: '分享邀请已超时' })
  }, TRANSFER_OFFER_TIMEOUT)
}

export function enqueueTransfer(io: RoomServer, transfer: Transfer) {
  const room = roomStore.getRoom(transfer.roomId)
  if (room) screening(room).transfers.step(transfer.id, 'queued')
  clearTimeout(transfer.invitationTimer)
  delete transfer.invitationTimer
  transfer.phase = 'queued'
  transfer.queueOrder = ++queueSequence
  publishState(io, transfer, { status: 'accepted' })
}

export function promoteTransfers(io: RoomServer, roomId: string) {
  const sessions = [...activeTransfers.values()].filter(
    session => session.roomId === roomId,
  )
  let slots =
    MAX_PARALLEL_TRANSFERS -
    sessions.filter(session => session.phase === 'active').length
  for (const session of sessions.sort(
    (a, b) => (a.queueOrder ?? 0) - (b.queueOrder ?? 0),
  )) {
    if (slots <= 0) break
    if (session.phase !== 'queued') continue
    slots--
    session.phase = 'active'
    const room = roomStore.getRoom(roomId)
    if (room) screening(room).transfers.step(session.id, 'connecting')
    io.to(session.receiverId).emit('transfer_accepted', session.id)
    io.to(session.senderId).emit('transfer_accepted', session.id)
  }
}

export function finishTransfer(
  io: RoomServer,
  transfer: Transfer,
  result: TransferResult,
  promote = true,
  source?: string,
) {
  if (activeTransfers.get(transfer.id) !== transfer) return
  clearTimeout(transfer.invitationTimer)
  const room = roomStore.getRoom(transfer.roomId)
  if (room) screening(room).transfers.finish(transfer.id, result, source)
  activeTransfers.delete(transfer.id)
  publishState(io, transfer, result)
  io.to(transfer.senderId).emit('transfer_ended', transfer.id, result)
  io.to(transfer.receiverId).emit('transfer_ended', transfer.id, result)
  if (promote) promoteTransfers(io, transfer.roomId)
}

export function endTransferOnLeave(
  io: RoomServer,
  roomId: string,
  socketId: string,
) {
  for (const transfer of activeTransfers.values()) {
    if (
      transfer.roomId === roomId &&
      (transfer.senderId === socketId || transfer.receiverId === socketId)
    )
      finishTransfer(
        io,
        transfer,
        {
          status: 'failed',
          reason: '对方已离开房间，请重新分享',
          failure: 'disconnected',
        },
        false,
        socketId,
      )
  }
  promoteTransfers(io, roomId)
}

export function invalidateTransfers(io: RoomServer, roomId: string) {
  for (const transfer of activeTransfers.values()) {
    if (transfer.roomId === roomId)
      finishTransfer(io, transfer, { status: 'cancelled' }, false)
  }
}
