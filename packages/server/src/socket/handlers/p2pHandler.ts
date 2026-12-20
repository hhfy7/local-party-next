import {
  failureKinds,
  transferCheckpoints,
  transferSteps,
  MAX_TRANSFER_BYTES,
  roomFile,
  isMatched,
  MAX_SHARE_RECIPIENTS,
  MAX_ICE_RESTARTS,
  ICE_OVERLAP_MS,
  type User,
} from '@local-party/shared'
import type { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  TransferResult,
} from '@local-party/shared'
import {
  readIceStatus,
  readIceTrace,
  recordOffer,
  recordMapping,
} from '../../state/iceStatus'
import { roomStore } from '../../state/roomStore'
import {
  transferContext,
  transferBuild,
  activeTransfers,
  inviteTransfer,
  finishTransfer,
  promoteTransfers,
  enqueueTransfer,
} from '../../state/transferState'
import { snapshotMedia } from '../../state/media'
import { appendMessage } from '../../state/chat'
import { log, logRejections } from '../../logger'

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
      transfer.revision !== room.media.revision
    )
      return
    // During the independent five-second socket grace period a receiver
    // can still commit a result sent just before learning of the break.
    const waitingForHost =
      !room.hostId &&
      socket.id === transfer.receiverId &&
      transfer.waiting?.senderId?.clientId === room.hostMemberId
    if (transfer.senderId !== room.hostId && !waitingForHost) return
    const peerId =
      socket.id === transfer.senderId ? transfer.receiverId : transfer.senderId
    if (socket.id !== transfer.senderId && socket.id !== transfer.receiverId)
      return
    return { room, transfer, peerId }
  }

  socket.on('send_transfer_offer', (file, revision, targets, ack) => {
    if (typeof ack !== 'function') return
    const room = roomStore.findRoomByUserSocketId(socket.id)
    const reply = logRejections('send_transfer_offer', room, ack)
    const host = room?.users.find(user => user.id === socket.id)
    if (!room || !host || host.awaitingReceipt || socket.id !== room.hostId)
      return reply({
        success: false,
        code: 'forbidden',
        error: '只有房主可以分享视频',
      })
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > MAX_SHARE_RECIPIENTS
    )
      return reply({
        success: false,
        code: 'invalid_input',
        error: '每次请选择一至两位接收成员',
      })
    if (revision !== room.media.revision)
      return reply({
        success: false,
        code: 'invalid_media',
        error: '影片已更换',
      })
    if (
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
      return reply({
        success: false,
        code: 'invalid_media',
        error: '文件信息无效',
      })
    const published = roomFile(room.media)
    if (published?.fileHash !== file.sha256 || published.fileSize !== file.size)
      return reply({
        success: false,
        code: 'invalid_media',
        error: '当前视频尚未验证',
      })

    const batch: { id: string; receiver: User }[] = []
    for (const target of targets) {
      const receiver = room.users.find(
        u => u.id === target?.receiverId && u.id !== socket.id,
      )
      if (!receiver || receiver.awaitingReceipt)
        return reply({
          success: false,
          code: 'member_missing',
          error: '接收成员暂不在线，请重新选择',
        })
      const { id, quick } = target
      if (
        quick !== undefined &&
        (targets.length !== 1 ||
          room.users.length !== 2 ||
          quick?.clientId !== receiver.clientId ||
          quick.username !== receiver.username)
      )
        return reply({
          success: false,
          code: 'member_missing',
          error: '分享对象已变化，请重新选择',
        })
      if (
        typeof id !== 'string' ||
        !id ||
        id.length > 128 ||
        activeTransfers.has(id) ||
        batch.some(t => t.id === id || t.receiver.id === receiver.id) ||
        room.messages.some(m => m.type === 'share' && m.transferId === id)
      )
        return reply({
          success: false,
          code: 'invalid_input',
          error: '重复或无效的分享邀请',
        })
      if (
        [...activeTransfers.values()].some(
          t =>
            t.roomId === room.id &&
            (t.receiverId === receiver.id ||
              t.waiting?.receiverId?.clientId === receiver.clientId),
        )
      )
        return reply({
          success: false,
          code: 'busy',
          error: '该成员已有文件分享',
        })
      if (isMatched(receiver, room.media))
        return reply({
          success: false,
          code: 'invalid_media',
          error: '该成员已匹配影片',
        })
      batch.push({ id, receiver })
    }
    const position = snapshotMedia(room).playback?.timestamp ?? 0
    for (const { id, receiver } of batch) {
      inviteTransfer(io, room, id, host, receiver, file.size)
      appendMessage(io, room, {
        type: 'share',
        transferId: id,
        sender: host.username,
        recipient: receiver.username,
        recipientClientId: receiver.clientId,
        content: published.fileName,
        size: file.size,
        revision,
        position,
        state: { status: 'offered' },
      })
      io.to(receiver.id).emit(
        'receive_transfer_offer',
        id,
        {
          name: published.fileName,
          type: file.type,
          size: published.fileSize,
          sha256: published.fileHash,
        },
        revision,
      )
    }
    reply({ success: true })
  })

  socket.on('accept_transfer', id => {
    const session = currentSession(id)
    if (
      !session ||
      socket.id !== session.transfer.receiverId ||
      session.transfer.phase !== 'invited'
    )
      return
    const receiver = session.room.users.find(user => user.id === socket.id)
    if (!receiver || isMatched(receiver, session.room.media))
      return finishTransfer(
        io,
        session.transfer,
        { status: 'cancelled' },
        receiver ? 'receiver_matched' : 'receiver_left',
      )
    enqueueTransfer(io, session.transfer)
    io.to(session.peerId).emit('transfer_queued', id)
    socket.emit('transfer_queued', id)
    promoteTransfers(io, session.room.id)
  })

  socket.on('request_ice_restart', (id, round) => {
    const session = currentSession(id)
    if (
      !session ||
      session.transfer.phase !== 'active' ||
      session.transfer.waiting ||
      socket.id !== session.transfer.receiverId ||
      !session.transfer.signals ||
      session.transfer.signals.answeredRound !== round ||
      round !== session.transfer.signals.iceRestarts ||
      round >= MAX_ICE_RESTARTS
    )
      return
    io.to(session.peerId).emit('ice_restart_requested', id, round)
  })

  socket.on('send_transfer_description', (id, description) => {
    const session = currentSession(id)
    if (session?.transfer.phase !== 'active' || session.transfer.waiting) return
    const expected =
      socket.id === session.transfer.senderId ? 'offer' : 'answer'
    if (
      description?.type !== expected ||
      typeof description.sdp !== 'string' ||
      !description.sdp.trim()
    )
      return
    const signals = session.transfer.signals
    const { round } = description
    if (
      !signals ||
      !Number.isInteger(round) ||
      round < signals.iceRestarts ||
      round > MAX_ICE_RESTARTS
    )
      return
    if (description.overlap !== undefined) {
      if (
        description.overlap !== true ||
        expected !== 'offer' ||
        round !== MAX_ICE_RESTARTS ||
        signals.iceRestarts !== round - 1 ||
        signals.answeredRound !== round - 1
      )
        return
      session.transfer.overlapUntil = Date.now() + ICE_OVERLAP_MS
    }
    if (expected === 'offer') {
      if (signals.offerForwarded ? round === signals.iceRestarts : round !== 0)
        return
      signals.iceRestarts = round
      signals.offerForwarded = true
      const entry = recordOffer(
        session.transfer,
        round,
        description.restartReason,
      )
      if (round > 0) {
        log('transfer.retry', {
          ...transferContext(session.transfer),
          iceRestarts: round,
          reason: entry.reason,
          overlap: !!description.overlap,
        })
      }
    } else {
      if (
        !signals.offerForwarded ||
        round !== signals.iceRestarts ||
        signals.answeredRound === round
      )
        return
      signals.answeredRound = round
    }
    io.to(session.peerId).emit('transfer_description', id, {
      round,
      type: expected,
      sdp: description.sdp,
      ...(description.overlap && { overlap: true as const }),
    })
  })

  socket.on('send_ice_candidate', (id, candidate) => {
    const session = currentSession(id)
    if (
      session?.transfer.phase !== 'active' ||
      session.transfer.waiting ||
      !session.transfer.signals ||
      !candidate
    )
      return
    const { signals, senderId, overlapUntil } = session.transfer
    // Keep the previous transport's trickle candidates alive only while
    // racing a separate final offer. Never rewind the active generation.
    if (
      candidate.round !== signals.iceRestarts &&
      !(
        candidate.round === signals.iceRestarts - 1 &&
        overlapUntil &&
        Date.now() < overlapUntil
      )
    )
      return
    const {
      round,
      candidate: address,
      sdpMid,
      sdpMLineIndex,
      usernameFragment,
    } = candidate
    if (
      typeof address !== 'string' ||
      (sdpMid !== null && typeof sdpMid !== 'string') ||
      (usernameFragment !== null && typeof usernameFragment !== 'string') ||
      (sdpMLineIndex !== null &&
        (!Number.isInteger(sdpMLineIndex) ||
          sdpMLineIndex < 0 ||
          sdpMLineIndex > 65535)) ||
      (address !== '' &&
        (!address.trim() || (sdpMid === null && sdpMLineIndex === null)))
    )
      return
    if (address) {
      const sender = socket.id === senderId
      signals[sender ? 'senderCandidates' : 'receiverCandidates']++
      if (/\styp srflx(?:\s|$)/.test(address)) {
        const key = sender ? 'senderMappedRound' : 'receiverMappedRound'
        signals[key] = Math.max(signals[key] ?? 0, round)
        recordMapping(session.transfer, round, sender ? 'sender' : 'receiver')
      }
    }
    io.to(session.peerId).emit('ice_candidate', id, {
      round,
      candidate: address,
      sdpMid,
      sdpMLineIndex,
      usernameFragment,
    })
  })

  socket.on('report_ice_status', (id, value) => {
    const transfer = currentSession(id)?.transfer
    if (transfer?.phase !== 'active' || transfer.waiting || !transfer.signals)
      return
    const status = readIceStatus(value, transfer.signals.iceRestarts)
    if (status) {
      const at = Date.now()
      transfer[socket.id === transfer.senderId ? 'senderIce' : 'receiverIce'] =
        {
          ...status,
          at,
          ...(status.checks && { sampledAt: at - (status.sampleAgeMs ?? 0) }),
        }
    }
  })

  socket.on('report_ice_trace', (id, value) => {
    const transfer = currentSession(id)?.transfer
    if (transfer?.phase !== 'active' || transfer.waiting || !transfer.iceRounds)
      return
    const receiver = socket.id === transfer.receiverId
    const trace = readIceTrace(
      value,
      transfer.iceRounds.map(item => item.round),
      receiver,
    )
    if (trace) transfer[receiver ? 'receiverTrace' : 'senderTrace'] = trace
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
    const reporter = socket.id === transfer.senderId ? 'sender' : 'receiver'
    if (result.status === 'failed') {
      finishTransfer(
        io,
        transfer,
        {
          status: 'failed',
          reason: result.reason.slice(0, 500),
          failure:
            result.failure && failureKinds.includes(result.failure)
              ? result.failure
              : 'unknown',
          ...(result.step &&
            transferSteps.includes(result.step) && { step: result.step }),
          ...(transfer.phase === 'active' &&
            result.checkpoint &&
            transferCheckpoints.includes(result.checkpoint) && {
              checkpoint: result.checkpoint,
            }),
          details: [
            typeof result.details === 'string'
              ? result.details.slice(0, 300)
              : '',
            `发送端版本 ${transferBuild(io, transfer.senderId)} · 接收端版本 ${transferBuild(io, transfer.receiverId)}`,
          ]
            .filter(Boolean)
            .join('\n'),
        },
        reporter,
      )
    } else finishTransfer(io, transfer, { status: result.status }, reporter)
  }
  socket.on('end_transfer', finish)
}
