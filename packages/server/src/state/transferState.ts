import {
  MAX_PARALLEL_TRANSFERS,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type TransferResult,
} from '@local-party/shared'
import type { Server } from 'socket.io'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
interface Transfer {
  id: string
  roomId: string
  revision: number
  senderId: string
  receiverId: string
  phase: 'invited' | 'queued' | 'active'
  queueOrder?: number
}
export const activeTransfers = new Map<string, Transfer>()
let queueSequence = 0
export function enqueueTransfer(transfer: Transfer) {
  transfer.phase = 'queued'
  transfer.queueOrder = ++queueSequence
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
    io.to(session.receiverId).emit('transfer_accepted', session.id)
    io.to(session.senderId).emit('transfer_accepted', session.id)
  }
}

export function finishTransfer(
  io: RoomServer,
  transfer: Transfer,
  result: TransferResult,
  promote = true,
) {
  activeTransfers.delete(transfer.id)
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
        { status: 'failed', reason: '对方已离开房间，请重新分享' },
        false,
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
