import { defaultSettings } from '@local-party/shared/admin'
import { saveRoom } from '../../state/recovery'
import { randomUUID } from 'node:crypto'
import type { Server, Socket } from 'socket.io'
import {
  ROOM_REQUEST_TIMEOUT,
  startDeadline,
  normalizeNickname,
  canTransferHostTo,
  type ClientToServerEvents,
  type Reply,
  type RoomReply,
  type ServerToClientEvents,
} from '@local-party/shared'
import type { RoomMember, RoomState } from '../../state/RoomState'
import {
  prepareRoom,
  authorizeJoin,
  canResume,
  allocateSeat,
  roomSnapshot,
} from '../../state/roomAdmission'
import { publicUser } from '../../state/publicUser'
import { snapshotMedia } from '../../state/media'
import { endTransferOnLeave, rejoinTransfers } from '../../state/transferState'
import { roomStore } from '../../state/roomStore'
import { log, roomFields, logRejections } from '../../logger'
import {
  sendRemovalLimits,
  activeProtection,
  finishProtection,
  protectHost,
  leaveRoom,
  promoteHost,
  type LeaveReason,
} from '../../state/roomMembership'
import { generateToken } from '../../utils/token'
import { rateLimit } from '../rateLimit'
import { clientAddress } from '../../utils/clientAddress'

import { screening } from '../../sessions/screening'

type RoomSocket = Socket<ClientToServerEvents, ServerToClientEvents>
type RoomServer = Server<ClientToServerEvents, ServerToClientEvents>
const createWait = rateLimit<RoomServer>(defaultSettings.createsPerMinute)
const joinWait = rateLimit<RoomServer>(defaultSettings.joinsPerMinute)
const renameWait = rateLimit<RoomState>(5)

function limited(action: string, wait: number) {
  return {
    success: false,
    code: 'rate_limited',
    error: action + '过于频繁，请在 ' + Math.ceil(wait / 1000) + ' 秒后重试',
  } as const
}

type Acknowledge = (reply: RoomReply) => void
function findRoomByCode(code: string, now = Date.now()) {
  if (typeof code !== 'string') return
  const room = roomStore.getRoom(code.toUpperCase())
  // The cleanup timer may still be queued when a join or its confirmation arrives.
  if (room?.emptyUntil !== undefined && room.emptyUntil <= now) return
  return room
}

function validEntry(data: {
  clientId: string
  requestId: string
  password?: string
}) {
  return (
    [data.clientId, data.requestId].every(
      value =>
        typeof value === 'string' && value.length > 0 && value.length <= 128,
    ) &&
    (data.password === undefined || typeof data.password === 'string')
  )
}

export const registerAuthHandlers = (
  io: RoomServer,
  socket: RoomSocket,
  writer: RoomState['writer'],
) => {
  const resolveAddress = clientAddress()
  function address(peer: RoomSocket) {
    const { address: direct, headers } = peer.handshake
    const forwarded = headers['x-forwarded-for']
    return (
      resolveAddress?.(
        direct,
        Array.isArray(forwarded) ? forwarded.at(-1) : forwarded,
      ) ??
      direct ??
      ''
    )
  }

  // A queued browser request cannot take an existing member's place. Confirm
  // intent on the original connection before checking the current room state.
  let challenge: { requestId: string } | undefined
  let membership: string | undefined
  let receipt:
    | {
        deadline: ReturnType<typeof startDeadline>
        rollback: (interrupted: boolean) => void
        confirm: (persisted: boolean) => void
      }
    | undefined

  function confirm(
    requestId: string,
    reply: Acknowledge,
    enter: (current: () => boolean) => void | Promise<void>,
  ) {
    const attempt = { requestId }
    challenge = attempt
    socket
      .timeout(ROOM_REQUEST_TIMEOUT)
      .emit('confirm_room', requestId, (error, current) => {
        if (challenge !== attempt) return
        if (error || current !== true) {
          challenge = undefined
          return reply({
            success: false,
            code: 'cancelled',
            error: '已取消进入房间',
          })
        }
        void enter(() => challenge === attempt)
      })
  }

  let paused: ReturnType<typeof leaveRoom>
  function release(reason: LeaveReason, destination?: string) {
    if (reason === 'switch' && paused && destination !== paused.roomId) {
      finishProtection(io, paused.roomId, paused.timer)
      paused = undefined
    }
    if (receipt) {
      receipt.deadline.cancel()
      receipt.rollback(reason !== 'leave' && reason !== 'switch')
      receipt = undefined
    }
    membership = undefined
    const protection = leaveRoom(io, socket, reason)
    if (reason === 'back' && protection) paused = protection
  }

  function admit(
    room: RoomState,
    member: RoomMember,
    requestId: string,
    reply: Acknowledge,
    kind: 'created' | 'joined' | 'returned',
    existingToken?: string,
    replaced = false,
    previousRequestId?: string,
    restoringHost = false,
  ) {
    challenge = undefined
    const previous = room.resumeTokens.get(member.clientId)
    const credential: { token: string; requestId: string } = {
      token: randomUUID(),
      requestId,
    }
    const pending = (room.pendingCredentials ??= new Map())
    pending.set(member.clientId, previous)
    room.resumeTokens.set(member.clientId, credential)
    membership = requestId
    const stillAdmitted = () =>
      roomStore.getRoom(room.id) === room &&
      room.users.includes(member) &&
      room.resumeTokens.get(member.clientId) === credential
    // A missing final ACK must not strand a seat or lock out a first-time guest.
    receipt = {
      deadline: startDeadline(10_000, () => {
        if (membership !== requestId) return
        // An admin close removes the seat but leaves the socket connected.
        if (!stillAdmitted()) {
          receipt = undefined
          membership = undefined
          return
        }
        release('timeout')
        socket.emit('kicked', '房间确认超时，请重新加入', 'timeout')
      }),
      confirm: persisted => {
        if (!stillAdmitted()) return
        // A blocked replacement write must not invalidate the credential still
        // on disk. The new request ID nevertheless supersedes the old tab.
        pending.delete(member.clientId)
        if (!persisted && existingToken) credential.token = existingToken
        room.interruptedReceipts?.delete(member.clientId)
        // Only the final receipt cancels the original protection deadline.
        const protection = activeProtection(io, room)
        // If everyone was provisional at expiry, the first confirmed user
        // claims the empty room. Its original owner can still reopen the film.
        if (
          restoringHost &&
          !room.hostId &&
          room.hostMemberId === member.clientId
        ) {
          roomStore.cancelHostProtection(room.id)
          room.hostId = socket.id
          paused = undefined
          io.to(room.id).emit('host_updated', socket.id)
          // Concurrent guests admitted after expiry saw an empty snapshot.
          if (!protection && room.media.source)
            io.to(room.id).emit('media_updated', snapshotMedia(room))
        }
        delete member.awaitingReceipt
        if (room.hostId === member.id) sendRemovalLimits(io, room)
        io.to(room.id).emit('user_updated', publicUser(member))
        screening(room).confirmed(member, kind, replaced)
        if (kind === 'returned')
          rejoinTransfers(io, room, member, previousRequestId)
        if (!room.hostId && !protection) void promoteHost(io, room)
        else void saveRoom(room)
      },
      rollback: interrupted => {
        if (room.resumeTokens.get(member.clientId) !== credential) return
        pending.delete(member.clientId)
        if (interrupted) {
          const lost = (room.interruptedReceipts ??= new Map())
          lost.set(member.clientId, credential)
        }
        if (previous) room.resumeTokens.set(member.clientId, previous)
        else room.resumeTokens.delete(member.clientId)
      },
    }
    void socket.join(room.id)
    reply(
      roomSnapshot(
        room,
        requestId,
        credential.token,
        member.clientId,
        restoringHost ? socket.id : room.hostId,
      ),
    )
  }

  socket.on('room_received', (requestId, persisted) => {
    if (!receipt || membership !== requestId || typeof persisted !== 'boolean')
      return
    if (receipt.deadline.expireIfDue()) return
    receipt.deadline.cancel()
    receipt.confirm(persisted)
    receipt = undefined
  })
  socket.on('leave_room', (requestId, reason) => {
    if (challenge?.requestId === requestId) challenge = undefined
    if (membership && membership === requestId)
      release(reason === 'back' ? 'back' : 'leave')
  })
  socket.on('disconnect', reason => {
    challenge = undefined
    release(reason)
  })

  socket.on('create_room', (data, ack) => {
    if (typeof ack !== 'function') return
    const reply = logRejections('create_room', undefined, ack)
    const username = normalizeNickname(data?.username)
    if (
      !data ||
      !validEntry(data) ||
      !username ||
      typeof data.roomName !== 'string'
    )
      return reply({
        success: false,
        code: 'invalid_input',
        error: '房间信息无效',
      })
    if (data.password && !/^\d{4}$/.test(data.password))
      return reply({
        success: false,
        code: 'invalid_password',
        error: '密码必须是4位数字',
      })
    confirm(data.requestId, reply, async current => {
      if (roomStore.isDraining())
        return reply({
          success: false,
          code: 'maintenance',
          error: '放映室正在维护，请稍后创建',
        })
      const wait = createWait(
        io,
        address(socket),
        writer.settings.createsPerMinute,
      )
      if (wait) return reply(limited('建房', wait))
      let prepared: ReturnType<typeof prepareRoom>
      try {
        prepared = prepareRoom({ ...data, username }, socket.id, writer)
        if (prepared.pending) await prepared.pending
      } catch {
        return reply({
          success: false,
          code: 'storage_unavailable',
          error: '场次记录暂时无法保存，请稍后再建房',
        })
      }
      const { room, host, session } = prepared
      if (!current() || socket.disconnected || roomStore.isDraining()) {
        void session.end('empty')
        return reply({ success: false, code: 'cancelled', error: '建房已取消' })
      }
      release('switch')
      roomStore.createRoom(room)
      admit(room, host, data.requestId, reply, 'created')
    })
  })

  socket.on('check_room_resume', (data, reply) => {
    if (typeof reply !== 'function') return
    if (
      !data ||
      ![data.roomId, data.clientId, data.instanceId, data.resumeToken].every(
        value =>
          typeof value === 'string' && value.length > 0 && value.length <= 128,
      )
    )
      return reply({ status: 'unavailable' })
    const now = Date.now()
    const room = findRoomByCode(data.roomId, now)
    if (!room || room.instanceId !== data.instanceId)
      return reply({ status: 'ended' })
    if (
      screening(room).closing ||
      !canResume(room, data.clientId, data) ||
      !allocateSeat(room, { id: socket.id, clientId: data.clientId }, true)
        .success
    )
      return reply({ status: 'unavailable' })
    reply({
      status: 'available',
      remainingMs: room.emptyUntil === undefined ? null : room.emptyUntil - now,
    })
  })

  socket.on('join_room', (data, ack) => {
    if (typeof ack !== 'function') return
    const room = findRoomByCode(data?.roomId)
    const reply = logRejections('join_room', room, ack)
    const username = normalizeNickname(data?.username)
    if (
      !data ||
      !validEntry(data) ||
      !username ||
      typeof data.roomId !== 'string' ||
      (data.instanceId !== undefined && typeof data.instanceId !== 'string') ||
      (data.token !== undefined && typeof data.token !== 'string') ||
      (data.previousRequestId !== undefined &&
        typeof data.previousRequestId !== 'string') ||
      (data.session !== undefined &&
        (typeof data.session?.instanceId !== 'string' ||
          typeof data.session.resumeToken !== 'string'))
    )
      return reply({
        success: false,
        code: 'invalid_input',
        error: '加入信息无效',
      })
    const ip = address(socket)
    // Do not let a full network quota interrupt confirmed sessions. The
    // admission check runs again after confirm_room, when the seat may differ.
    if (
      !room ||
      !data.session ||
      !canResume(room, data.clientId, data.session, data.previousRequestId)
    ) {
      const wait = joinWait(io, ip, writer.settings.joinsPerMinute)
      if (wait) return reply(limited('入房', wait))
    }
    if (data.instanceId !== undefined && room?.instanceId !== data.instanceId)
      return reply({
        success: false,
        code: 'session_ended',
        error: '本场放映已结束。',
      })
    if (!room)
      return reply({
        success: false,
        code: 'room_missing',
        error: '房间不存在',
      })
    confirm(data.requestId, reply, () => {
      if (findRoomByCode(room.id) !== room)
        return reply({
          success: false,
          code: 'room_missing',
          error: '房间不存在',
        })
      const denied = authorizeJoin(room, { ...data, username }, ip, Date.now())
      if (denied) return reply(denied)
      const member: RoomMember = {
        alias: screening(room).alias(data.clientId),
        awaitingReceipt: true,
        id: socket.id,
        roomId: room.id,
        username,
        clientId: data.clientId,
      }
      activeProtection(io, room)
      const seat = allocateSeat(room, member, !!data.session)
      if (!seat.success) return reply(seat)
      if (roomStore.findRoomByUserSocketId(socket.id) !== room)
        release('switch', room.id)
      else if (receipt)
        return reply({
          success: false,
          code: 'busy',
          error: '正在确认入房，请稍后重试',
        })
      const { duplicate } = seat
      if (data.session) {
        // A reconnect must still work if the saved name is stale.
        const previous = screening(room).lastNickname(member.clientId)
        if (
          previous &&
          previous !== username &&
          renameWait(room, member.clientId)
        )
          member.username = previous
      }
      const replacingHost = duplicate?.id === room.hostId
      if (duplicate) {
        if (duplicate.id !== socket.id)
          endTransferOnLeave(
            io,
            room.id,
            duplicate.id,
            data.session && data.previousRequestId && !duplicate.awaitingReceipt
              ? {
                  clientId: duplicate.clientId,
                  requestId: data.previousRequestId,
                }
              : undefined,
          )
        // Snapshot before removal, while the host's duration still bounds the clock.
        const previousMedia = replacingHost ? snapshotMedia(room) : null
        roomStore.removeMember(room, duplicate.id)
        screening(room).leave(duplicate, 'replaced')
        if (previousMedia) protectHost(io, room, duplicate, previousMedia)
        if (duplicate.id !== socket.id) {
          const old = io.sockets.sockets.get(duplicate.id)
          old?.emit('kicked', '您已在其他标签页或设备登录', 'replaced')
          old?.disconnect(true)
        }
        io.to(room.id).emit('user_left', duplicate.id)
      }

      roomStore.cancelCleanup(room.id)
      const restoringHost = replacingHost || seat.restoringHost
      if (room.media.source?.kind === 'online') {
        member.matchedRevision = room.media.revision
        member.playbackStatus = 'loading'
      }
      roomStore.addMember(room, member)
      admit(
        room,
        member,
        data.requestId,
        reply,
        data.session ? 'returned' : 'joined',
        data.session?.resumeToken,
        !!duplicate,
        data.previousRequestId,
        restoringHost,
      )
      socket.to(room.id).emit('user_joined', publicUser(member))
    })
  })

  socket.on('update_nickname', (nickname, callback) => {
    if (typeof callback !== 'function') return
    const member = roomStore.findConfirmedMember(socket.id)
    if (!member) {
      callback({ success: false, code: 'not_connected', error: '房间尚未连接' })
      return
    }
    const { room, user } = member
    const name = normalizeNickname(nickname)
    if (!name) {
      callback({
        success: false,
        code: 'invalid_input',
        error: '昵称需为 1–12 个字符',
      })
      return
    }
    const previous = user.username
    if (name === previous) return callback({ success: true })
    const wait = renameWait(room, user.clientId)
    if (wait) return callback(limited('改名', wait))
    user.username = name
    screening(room).renamed(user, previous)
    io.to(room.id).emit('user_updated', publicUser(user))
    callback({ success: true })
  })

  // --- 生成邀请 Token ---
  socket.on('generate_invite_token', (data, callback) => {
    if (typeof callback !== 'function') return
    const roomId = data?.roomId
    // 只有房内的用户可以生成 Token
    const room = findRoomByCode(roomId)
    if (!room || roomStore.findConfirmedMember(socket.id)?.room !== room) {
      callback({ success: false, code: 'forbidden', error: '无权操作' })
      return
    }

    if (!room.password) {
      callback({ success: true })
      return
    }

    const minutes = room.writer.settings.inviteMinutes
    const token = generateToken(room.instanceId, minutes)
    callback({ success: true, token, minutes })
  })

  function confirmChange(
    saved: Promise<boolean>,
    reply: (result: Reply) => void,
  ) {
    void saved.then(ok =>
      reply(
        ok
          ? { success: true }
          : {
              success: false,
              code: 'storage_unavailable',
              error: '操作已生效，但无法保存，服务重启后可能丢失',
            },
      ),
    )
  }

  socket.on('transfer_host', (data, ack) => {
    if (typeof ack !== 'function') return
    const { room, user: host } = roomStore.findConfirmedMember(socket.id) ?? {}
    const reply = logRejections('transfer_host', room, ack)
    if (!room || !host || room.hostId !== socket.id)
      return reply({
        success: false,
        code: 'forbidden',
        error: '只有当前房主可以移交房主',
      })
    if (
      data?.instanceId !== room.instanceId ||
      data.revision !== room.media.revision
    )
      return reply({
        success: false,
        code: 'invalid_media',
        error: '房间或影片已变化，请重新确认',
      })
    const target = room.users.find(user => user.id === data.targetUserId)
    if (
      !target ||
      target === host ||
      target.awaitingReceipt ||
      target.clientId !== data.targetClientId ||
      target.username !== data.targetName
    )
      return reply({
        success: false,
        code: 'member_missing',
        error: '成员已变化，请重新选择',
      })
    if (!canTransferHostTo(target, room.media))
      return reply({
        success: false,
        code: 'invalid_media',
        error: '对方暂时无法播放当前影片',
      })
    confirmChange(promoteHost(io, room, target), reply)
  })

  // --- 踢人 (Kick User) ---
  socket.on('kick_user', (data, reply) => {
    if (typeof reply !== 'function') return
    const targetUserId = data?.targetUserId
    const room = roomStore.findRoomByUserSocketId(socket.id)

    const callback = logRejections('kick_user', room, reply)

    // 1. 验证房间存在
    if (!room) {
      callback({ success: false, code: 'room_missing', error: '房间不存在' })
      return
    }

    // 2. 验证是否为房主
    if (
      room.hostId !== socket.id ||
      !roomStore.findConfirmedMember(socket.id)
    ) {
      callback({
        success: false,
        code: 'forbidden',
        error: '权限不足：只有房主可以踢人',
      })
      return
    }

    // 3. 验证目标用户是否存在且不是自己
    const targetUser = room.users.find(u => u.id === targetUserId)
    if (!targetUser) {
      callback({
        success: false,
        code: 'member_missing',
        error: '目标用户不存在',
      })
      return
    }
    if (targetUserId === socket.id) {
      callback({ success: false, code: 'forbidden', error: '不能踢自己' })
      return
    }

    // 4. 执行踢人逻辑
    const targetSocket = io.sockets.sockets.get(targetUserId)
    if (targetSocket) {
      const bannedAt = Date.now()
      const { banIpMinutes, banNameMinutes } = room.writer.settings
      room.bannedUsers.push({
        ip: address(targetSocket),
        username: targetUser.username,
        clientId: targetUser.clientId,
        bannedAt,
        ipUntil: bannedAt + banIpMinutes * 60_000,
        nameUntil: bannedAt + banNameMinutes * 60_000,
      })

      if (targetUser.clientId) {
        room.bannedClients.add(targetUser.clientId)
        // 同时也从白名单移除
        room.pendingCredentials?.delete(targetUser.clientId)
        room.resumeTokens.delete(targetUser.clientId)
        room.interruptedReceipts?.delete(targetUser.clientId)
      }

      log('room.kicked', {
        ...roomFields(room, targetUser),
      })
      // 通知被踢用户
      targetSocket.emit('kicked', '您已被房主移出房间', 'removed')
      // 强制断开连接
      targetSocket.disconnect(true)

      // Disconnect normally performs removal synchronously; use the same owner if it did not.
      leaveRoom(io, targetSocket)
      return confirmChange(saveRoom(room), callback)
    }

    callback({ success: false, code: 'member_missing', error: '成员已离开' })
  })
}
