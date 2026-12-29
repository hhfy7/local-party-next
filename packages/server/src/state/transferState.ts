import {
  formatIceStatus,
  formatIceTimeline,
  pathEvidence,
  type TransferEvidence,
} from './iceStatus'
import { screening } from '../sessions/screening'
import {
  ICE_LAN_HINT,
  isMatched,
  MAX_PARALLEL_TRANSFERS,
  TRANSFER_OFFER_TIMEOUT,
  TRANSFER_REJOIN_MS,
  type ClientToServerEvents,
  type IceTrace,
  type IceReceipt,
  type ServerToClientEvents,
  type TransferResult,
  type User,
  type ShareMessage,
} from '@local-party/shared'
import type { Server } from 'socket.io'

import { roomStore } from './roomStore'
import type { RoomState } from './RoomState'
import { log, roomFields } from '../logger'
import { generateRecordId } from '../utils/idGenerator'

type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
interface Rejoining {
  clientId: string
  requestId: string
}
interface Transfer extends TransferEvidence {
  roomId: string
  revision: number
  senderId: string
  receiverId: string
  phase: 'invited' | 'queued' | 'active'
  waiting?: {
    timer: ReturnType<typeof setTimeout>
    senderId?: Rejoining
    receiverId?: Rejoining
  }
  queueOrder?: number
  invitationTimer?: ReturnType<typeof setTimeout>
}
export const activeTransfers = new Map<string, Transfer>()
let queueSequence = 0

export function transferContext(transfer: Transfer) {
  const room = roomStore.getRoom(transfer.roomId)
  return {
    ...(room && roomFields(room)),
    ...(room && screening(room).transfers.people(transfer.id)),
    taskId: transfer.taskId,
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
    taskId: generateRecordId(),
    senderBuild: transferBuild(io, sender.id),
    receiverBuild: transferBuild(io, receiver.id),
    roomId: room.id,
    revision: room.media.revision,
    senderId: sender.id,
    receiverId: receiver.id,
    phase: 'invited',
  }
  screening(room).transfers.invite(transfer, sender, receiver, size)
  log('transfer.offered', transferContext(transfer))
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
  const room = roomStore.getRoom(roomId)
  if (!room) return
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
    // A queued viewer can open the file locally while both slots are busy.
    const receiver = room.users.find(user => user.id === session.receiverId)
    if (!receiver || isMatched(receiver, room.media)) {
      finishTransfer(
        io,
        session,
        { status: 'cancelled' },
        receiver ? 'receiver_matched' : 'receiver_left',
        false,
      )
      continue
    }
    slots--
    session.phase = 'active'
    session.signals = {
      iceRestarts: 0,
      offerForwarded: false,
      senderCandidates: 0,
      receiverCandidates: 0,
    }
    screening(room).transfers.step(session.id, 'connecting')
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
  clearTimeout(transfer.waiting?.timer)
  activeTransfers.delete(transfer.id)
  const room = roomStore.getRoom(transfer.roomId)
  const side =
    trigger === 'sender' || trigger === 'sender_left'
      ? 'sender'
      : trigger === 'receiver' || trigger === 'receiver_left'
        ? 'receiver'
        : null
  const context = transferContext(transfer)
  const task =
    room && screening(room).transfers.finish(transfer.id, result, side)
  log(
    result.status === 'failed' ? 'transfer.failed' : 'transfer.ended',
    {
      ...context,
      percent: task?.diagnosis?.percent,
      connectMs:
        task?.diagnosis?.connectingAt !== undefined &&
        (task.diagnosis.readyAt !== undefined || task.step === 'connecting')
          ? Math.max(
              0,
              (task.diagnosis.readyAt ?? task.updated) -
                task.diagnosis.connectingAt,
            )
          : undefined,
      phase: transfer.phase,
      status: result.status,
      trigger,
      step: task?.step,
      failure: task?.failure ?? undefined,
      side: task?.side ?? undefined,
      iceRestarts: transfer.signals?.iceRestarts,
      ...(result.status === 'failed' && {
        ...transfer.signals,
        ...(result.checkpoint === 'ice' && pathEvidence(transfer)),
        overlap: !!transfer.overlapUntil,
        senderRound: transfer.senderIce?.round,
        receiverRound: transfer.receiverIce?.round,
        senderTested: transfer.senderIce?.checks?.tested,
        senderResponded: transfer.senderIce?.checks?.responded,
        senderIncoming: transfer.senderIce?.checks?.incoming,
        senderSucceeded: transfer.senderIce?.checks?.succeeded,
        receiverTested: transfer.receiverIce?.checks?.tested,
        receiverResponded: transfer.receiverIce?.checks?.responded,
        receiverIncoming: transfer.receiverIce?.checks?.incoming,
        receiverSucceeded: transfer.receiverIce?.checks?.succeeded,
        answerForwarded: transfer.signals?.answeredRound !== undefined,
        checkpoint: result.checkpoint,
      }),
      durationMs: task && Math.max(0, task.updated - task.started),
    },
    task?.diagnosis,
  )
}

export function interruptTransfers(roomId: string) {
  for (const transfer of activeTransfers.values())
    if (transfer.roomId === roomId)
      finishTask(transfer, { status: 'interrupted' }, 'shutdown')
}

function lastMapping(round?: number) {
  if (round === undefined) return '未见'
  return round === 0 ? '首轮' : `第 ${round} 次重试`
}

function transferBuild(io: RoomServer, id: string) {
  const hash = io.sockets.sockets.get(id)?.handshake.auth?.build
  return typeof hash === 'string' && /^[0-9a-f]{7,64}$/.test(hash)
    ? hash.slice(0, 12)
    : '未知'
}

export function finishTransfer(
  io: RoomServer,
  transfer: Transfer,
  result: TransferResult,
  trigger: Trigger,
  promote = true,
) {
  if (activeTransfers.get(transfer.id) !== transfer) return
  // Preserve the reported failure before composing the room-facing summary.
  finishTask(transfer, result, trigger)
  if (result.status === 'failed') {
    const signals = transfer.signals
    const { senderIce, receiverIce } = transfer
    const reported =
      (senderIce || receiverIce) &&
      (result.step === 'connecting' ||
        result.failure === 'connection' ||
        result.checkpoint === 'ice' ||
        result.checkpoint === 'interrupted')
    const facts = pathEvidence(transfer)
    const noResponse = result.checkpoint === 'ice' && facts.noResponse
    const bothMapped = facts.bothMapped
    const reason =
      bothMapped && noResponse && result.failure === 'timeout'
        ? '两台设备暂时无法直连，视频还没开始传。' +
          ICE_LAN_HINT +
          '也可连同一个非访客 Wi-Fi 再试，或各自打开同一文件。'
        : result.reason
    result = {
      ...result,
      reason,
      details: [
        noResponse && '最近一次检查时，双方都发出了直连探测，但都没收到回应。',
        reported && formatIceStatus('发送端', senderIce) + '\n',
        reported && formatIceStatus('接收端', receiverIce) + '\n',
        reported &&
          [senderIce, receiverIce].some(status =>
            status?.errors.some(error => error.code === 701),
          ) &&
          '701 表示浏览器曾无法联系对应的 STUN 服务，其他轮次或网络接口仍可能成功。',
        result.details,
        `发送端版本 ${transfer.senderBuild ?? '未知'} · 接收端版本 ${transfer.receiverBuild ?? '未知'}`,
        signals &&
          `服务端转发 offer ${signals.offerForwarded ? '是' : '否'} / answer ${signals.answeredRound !== undefined ? '是' : '否'} · ICE 发送端 ${signals.senderCandidates} / 接收端 ${signals.receiverCandidates} · 重试 ${signals.iceRestarts} 次${transfer.overlapUntil ? '（末轮重叠连接）' : ''}`,
        signals &&
          (signals.senderCandidates || signals.receiverCandidates) &&
          `独立候选中最后见到映射地址 · 发送端 ${lastMapping(signals.senderMappedRound)} / 接收端 ${lastMapping(signals.receiverMappedRound)}`,
        transfer.iceRounds &&
          (result.step === 'connecting' || result.checkpoint === 'ice') &&
          formatIceTimeline(transfer.iceRounds),
        `任务编号 ${transfer.taskId}`,
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }
  publishState(io, transfer, result)
  // Detailed paths stay out of room history and broadcasts.
  const receipt = (peer?: IceTrace): [IceReceipt?] => {
    if (
      result.status !== 'completed' &&
      (result.status !== 'failed' ||
        !transfer.iceRounds ||
        (!transfer.senderTrace && !transfer.receiverTrace))
    )
      return []
    return [
      {
        ...(peer && { peer }),
        overlap: !!transfer.overlapUntil,
        rounds: transfer.iceRounds?.map(item => item.round) ?? [],
        taskId: transfer.taskId,
        senderBuild: transfer.senderBuild ?? '未知',
        receiverBuild: transfer.receiverBuild ?? '未知',
      },
    ]
  }
  io.to(transfer.senderId).emit(
    'transfer_ended',
    transfer.id,
    result,
    ...receipt(transfer.receiverTrace),
  )
  io.to(transfer.receiverId).emit(
    'transfer_ended',
    transfer.id,
    result,
    ...receipt(transfer.senderTrace),
  )
  if (promote) promoteTransfers(io, transfer.roomId)
}

function lostPeer(
  io: RoomServer,
  transfer: Transfer,
  sender: boolean,
  promote = true,
) {
  finishTransfer(
    io,
    transfer,
    {
      status: 'failed',
      reason: transfer.waiting
        ? '未能恢复原房间连接，请重新分享'
        : '对方已离开房间，请重新分享',
      failure: 'disconnected',
    },
    sender ? 'sender_left' : 'receiver_left',
    promote,
  )
}

export function endTransferOnLeave(
  io: RoomServer,
  roomId: string,
  socketId: string,
  reconnect?: Rejoining,
) {
  for (const transfer of activeTransfers.values()) {
    const sender = transfer.senderId === socketId
    if (
      transfer.roomId !== roomId ||
      (!sender && transfer.receiverId !== socketId)
    )
      continue
    // Only a negotiated peer can survive a transport break. A single grace
    // period also bounds the slot when both sockets disappear together.
    if (reconnect && transfer.signals?.answeredRound !== undefined) {
      transfer.waiting ??= {
        timer: setTimeout(
          () => lostPeer(io, transfer, !!transfer.waiting?.senderId),
          TRANSFER_REJOIN_MS,
        ),
      }
      transfer.waiting[sender ? 'senderId' : 'receiverId'] = reconnect
      io.to(sender ? transfer.receiverId : transfer.senderId).emit(
        'transfer_interrupted',
        transfer.id,
      )
    } else lostPeer(io, transfer, sender, false)
  }
  promoteTransfers(io, roomId)
}

// Called only after the authenticated room receipt. A new tab may hold the
// room credential but cannot claim the old page's live PeerConnection.
export function rejoinTransfers(
  io: RoomServer,
  room: RoomState,
  user: User,
  previousRequestId?: string,
) {
  for (const transfer of activeTransfers.values()) {
    const waiting = transfer.waiting
    if (!waiting || transfer.roomId !== room.id) continue
    const key =
      waiting.senderId?.clientId === user.clientId ? 'senderId' : 'receiverId'
    const original = waiting[key]
    if (original?.clientId !== user.clientId) continue
    if (
      previousRequestId !== original.requestId ||
      room.media.revision !== transfer.revision ||
      (key === 'senderId' ? room.hostId !== user.id : room.hostId === user.id)
    ) {
      lostPeer(io, transfer, key === 'senderId')
      continue
    }
    transfer[key] = user.id
    delete waiting[key]
    screening(room).transfers.rebind(transfer.id, user.id, key)
    if (waiting.senderId || waiting.receiverId) continue
    clearTimeout(waiting.timer)
    delete transfer.waiting
    log('transfer.rejoined', transferContext(transfer))
    io.to(transfer.receiverId).emit(
      'transfer_rejoined',
      transfer.id,
      transfer.senderId,
    )
    io.to(transfer.senderId).emit(
      'transfer_rejoined',
      transfer.id,
      transfer.receiverId,
    )
  }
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
