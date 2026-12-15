import { screening } from '../sessions/screening'
import {
  MAX_PARALLEL_TRANSFERS,
  TRANSFER_OFFER_TIMEOUT,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type TransferResult,
  type User,
  type ShareMessage,
} from '@local-party/shared'
import type { Server } from 'socket.io'

import { roomStore } from './roomStore'
import type { RoomState } from './RoomState'
import { log, logRef, memberNumber } from '../logger'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
interface Transfer {
  id: string
  roomId: string
  revision: number
  senderId: string
  receiverId: string
  phase: 'invited' | 'queued' | 'active'
  signals?: {
    offerForwarded: boolean
    answerForwarded: boolean
    senderCandidates: number
    receiverCandidates: number
  }
  queueOrder?: number
  invitationTimer?: ReturnType<typeof setTimeout>
}
export const activeTransfers = new Map<string, Transfer>()
let queueSequence = 0

function transferContext(transfer: Transfer) {
  const room = roomStore.getRoom(transfer.roomId)
  return {
    room: room && logRef(room),
    transfer: logRef(transfer),
    revision: transfer.revision,
  }
}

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

export function inviteTransfer(
  io: RoomServer,
  room: RoomState,
  id: string,
  sender: User,
  receiver: User,
  size: number,
) {
  const transfer: Transfer = {
    id,
    roomId: room.id,
    revision: room.media.revision,
    senderId: sender.id,
    receiverId: receiver.id,
    phase: 'invited',
  }
  screening(room).transfers.invite(transfer, sender, receiver, size)
  log('transfer.offered', {
    ...transferContext(transfer),
    receiver: memberNumber(room, receiver.clientId),
  })
  activeTransfers.set(transfer.id, transfer)
  transfer.invitationTimer = setTimeout(() => {
    finishTransfer(
      io,
      transfer,
      { status: 'failed', reason: '分享邀请已超时', failure: 'timeout' },
      'invitation_timeout',
    )
  }, TRANSFER_OFFER_TIMEOUT)
}

export function enqueueTransfer(io: RoomServer, transfer: Transfer) {
  const room = roomStore.getRoom(transfer.roomId)
  if (room) screening(room).transfers.step(transfer.id, 'queued')
  clearTimeout(transfer.invitationTimer)
  delete transfer.invitationTimer
  transfer.phase = 'queued'
  transfer.queueOrder = ++queueSequence
  log('transfer.queued', transferContext(transfer))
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
    session.signals = {
      offerForwarded: false,
      answerForwarded: false,
      senderCandidates: 0,
      receiverCandidates: 0,
    }
    const room = roomStore.getRoom(roomId)
    if (room) screening(room).transfers.step(session.id, 'connecting')
    log('transfer.started', transferContext(session))
    io.to(session.receiverId).emit('transfer_accepted', session.id)
    io.to(session.senderId).emit('transfer_accepted', session.id)
  }
}

type Trigger =
  | 'sender'
  | 'receiver'
  | 'sender_left'
  | 'receiver_left'
  | 'media_changed'
  | 'admin_close'
  | 'invitation_timeout'
  | 'receiver_matched'

function finishTask(
  transfer: Transfer,
  result: TransferResult | { status: 'interrupted' },
  trigger: Trigger | 'shutdown',
) {
  clearTimeout(transfer.invitationTimer)
  activeTransfers.delete(transfer.id)
  const room = roomStore.getRoom(transfer.roomId)
  const side =
    trigger === 'sender' || trigger === 'sender_left'
      ? 'sender'
      : trigger === 'receiver' || trigger === 'receiver_left'
        ? 'receiver'
        : null
  const task =
    room && screening(room).transfers.finish(transfer.id, result, side)
  log(result.status === 'failed' ? 'transfer.failed' : 'transfer.ended', {
    ...transferContext(transfer),
    phase: transfer.phase,
    status: result.status,
    trigger,
    step: task?.step,
    failure: task?.failure ?? undefined,
    side: task?.side ?? undefined,
    ...(result.status === 'failed' && {
      ...transfer.signals,
      checkpoint: result.checkpoint,
    }),
    durationMs: task && Math.max(0, task.updated - task.started),
  })
}

export function interruptTransfers(roomId: string) {
  for (const transfer of activeTransfers.values())
    if (transfer.roomId === roomId)
      finishTask(transfer, { status: 'interrupted' }, 'shutdown')
}

export function finishTransfer(
  io: RoomServer,
  transfer: Transfer,
  result: TransferResult,
  trigger: Trigger,
  promote = true,
) {
  if (activeTransfers.get(transfer.id) !== transfer) return
  if (result.status === 'failed') {
    const signals = transfer.signals
    result = {
      ...result,
      details: [
        result.details,
        signals &&
          `服务端转发 offer ${signals.offerForwarded ? '是' : '否'} / answer ${signals.answerForwarded ? '是' : '否'} · ICE 发送端 ${signals.senderCandidates} / 接收端 ${signals.receiverCandidates}`,
        `分享日志编号 ${logRef(transfer)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }
  finishTask(transfer, result, trigger)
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
        transfer.senderId === socketId ? 'sender_left' : 'receiver_left',
        false,
      )
  }
  promoteTransfers(io, roomId)
}

export function invalidateTransfers(
  io: RoomServer,
  roomId: string,
  trigger: 'media_changed' | 'admin_close' = 'media_changed',
) {
  for (const transfer of activeTransfers.values()) {
    if (transfer.roomId === roomId)
      finishTransfer(io, transfer, { status: 'cancelled' }, trigger, false)
  }
}
