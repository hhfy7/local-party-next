import { randomUUID } from 'node:crypto'
import {
  emptyMedia,
  ROOM_CAPACITY,
  normalizeNickname,
} from '@local-party/shared'
import type { RoomState } from '../../state/RoomState'
import { snapshotMedia, resetMedia } from '../../state/media'
import { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  User,
} from '@local-party/shared'
import { endTransferOnLeave } from '../../state/transferState'
import { roomStore, hostTransferTimers } from '../../state/roomStore'
import { leaveRoom } from '../../state/roomMembership'
import { generateRoomId } from '../../utils/idGenerator'
import { generateToken, verifyToken } from '../../utils/token'
import { log, logRef, logRejections, memberNumber } from '../../logger'

const findRoomByCode = (code: string) =>
  typeof code === 'string' ? roomStore.getRoom(code.toUpperCase()) : undefined

export const registerAuthHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) => {
  // --- 创建房间 ---
  socket.on('create_room', (data, reply) => {
    if (typeof reply !== 'function') return
    const callback = logRejections('create_room', undefined, reply)
    if (roomStore.isDraining()) {
      callback({
        success: false,
        code: 'maintenance',
        error: '放映室正在维护，请稍后创建',
      })
      return
    }
    const safeUsername = normalizeNickname(data?.username)
    if (
      !data ||
      typeof data.roomName !== 'string' ||
      !safeUsername ||
      typeof data.clientId !== 'string' ||
      !data.clientId ||
      data.clientId.length > 128 ||
      (data.password !== undefined && typeof data.password !== 'string')
    ) {
      callback({ success: false, code: 'invalid_input', error: '房间信息无效' })
      return
    }
    const { roomName, password, clientId } = data
    // 校验密码格式：必须为4位数字（如果有设置）
    if (password && !/^\d{4}$/.test(password)) {
      callback({
        success: false,
        code: 'invalid_password',
        error: '密码必须是4位数字',
      })
      return
    }

    let roomId = generateRoomId()
    while (roomStore.getRoom(roomId)) roomId = generateRoomId()

    const newUser: User = {
      id: socket.id,
      username: safeUsername,
      clientId,
      roomId,
    }

    const resumeToken = randomUUID()
    const newRoom: RoomState = {
      id: roomId,
      name: roomName.trim().substring(0, 30) || `${safeUsername}的房间`,
      password,
      hostId: socket.id,
      hostMemberId: clientId,
      users: [newUser],
      messages: [],
      media: emptyMedia(),
      bannedUsers: [],
      resumeTokens: new Map([[clientId, resumeToken]]),
      bannedClients: new Set(),
    }

    leaveRoom(io, socket, 'switch')
    roomStore.createRoom(newRoom)
    socket.join(roomId)

    socket.emit('room_joined', {
      roomId,
      roomName: newRoom.name,
      hostId: newRoom.hostId,
      resumeToken,
      history: [],
      users: [newUser],
      media: newRoom.media,
    })

    log('room.created', {
      room: logRef(newRoom),
      member: memberNumber(newRoom, clientId),
    })
    callback({ success: true, roomId })
  })

  // --- 加入房间 ---
  socket.on('join_room', (data, reply) => {
    if (typeof reply !== 'function') return
    const room = findRoomByCode(data?.roomId)
    const callback = logRejections('join_room', room, reply)
    const safeUsername = normalizeNickname(data?.username)
    if (
      !data ||
      typeof data.roomId !== 'string' ||
      !safeUsername ||
      typeof data.clientId !== 'string' ||
      !data.clientId ||
      data.clientId.length > 128 ||
      (data.password !== undefined && typeof data.password !== 'string') ||
      (data.token !== undefined && typeof data.token !== 'string') ||
      (data.resumeToken !== undefined && typeof data.resumeToken !== 'string')
    ) {
      callback({ success: false, code: 'invalid_input', error: '加入信息无效' })
      return
    }
    const { password, token, clientId, resumeToken } = data

    if (!room) {
      callback({ success: false, code: 'room_missing', error: '房间不存在' })
      return
    }

    const roomId = room.id
    if (
      roomStore.isDraining() &&
      !room.users.length &&
      !hostTransferTimers.has(roomId)
    ) {
      callback({
        success: false,
        code: 'maintenance',
        error: '放映室正在维护，请稍后加入',
      })
      return
    }
    const issuedToken = room.resumeTokens.get(clientId)
    const isReturning = !!issuedToken && resumeToken === issuedToken
    // --- 黑名单检查 (Ban Check) ---
    // 1. Check Client ID (Strong Ban)
    if (room.bannedClients.has(clientId)) {
      callback({
        success: false,
        code: 'banned',
        error: '您已被禁止进入此房间',
      })
      return
    }

    const clientIp =
      socket.handshake.address || socket.handshake.headers['x-forwarded-for']
    const now = Date.now()
    const BAN_DURATION = 5 * 60 * 1000 // 5分钟

    room.bannedUsers = room.bannedUsers.filter(
      ban => now - ban.bannedAt < BAN_DURATION,
    )
    if (!isReturning) {
      const ban = room.bannedUsers.find(
        record =>
          (clientIp && record.ip === clientIp) ||
          record.username === safeUsername ||
          record.clientId === clientId,
      )
      if (ban) {
        const remaining = Math.ceil(
          (BAN_DURATION - (now - ban.bannedAt)) / 60000,
        )
        callback({
          success: false,
          code: 'banned',
          error: `您已被移出房间，请等待 ${remaining} 分钟后重试`,
        })
        return
      }
    }
    if (issuedToken && !isReturning) {
      callback({
        success: false,
        code: 'identity_conflict',
        error: '无法恢复原成员身份',
      })
      return
    }
    if (room.password && !isReturning && room.password !== password) {
      if (!token) {
        callback({
          success: false,
          code: password ? 'wrong_password' : 'password_required',
          error: password ? '密码错误' : '请输入房间密码',
        })
        return
      }
      if (!verifyToken(token, roomId)) {
        callback({
          success: false,
          code: 'invalid_invite',
          error: '免密邀请已失效，请输入房间密码',
        })
        return
      }
    }

    const pendingProtection = hostTransferTimers.get(roomId)
    const restoringHost =
      isReturning && pendingProtection?.expectedHostClientId === clientId
    const duplicate = room.users.find(user => user.clientId === clientId)
    if (
      !duplicate &&
      room.users.length >=
        ROOM_CAPACITY - (pendingProtection && !restoringHost ? 1 : 0)
    ) {
      callback({
        success: false,
        code: 'room_full',
        error: `房间已满 (上限${ROOM_CAPACITY}人)`,
      })
      return
    }

    const previousRoom = roomStore.findRoomByUserSocketId(socket.id)
    if (
      previousRoom?.id === room.id &&
      previousRoom.users.find(member => member.id === socket.id)?.clientId !==
        clientId
    ) {
      callback({
        success: false,
        code: 'identity_conflict',
        error: '当前连接身份已变更，请重新连接',
      })
      return
    }
    if (previousRoom && previousRoom.id !== room.id)
      leaveRoom(io, socket, 'switch')

    const replacingHost = duplicate?.id === room.hostId
    if (duplicate) {
      // 先移除被替换的记录，确保同步触发的 disconnect 不会重复移除成员。
      if (duplicate.id !== socket.id)
        endTransferOnLeave(io, room.id, duplicate.id)
      roomStore.removeMember(room, duplicate.id)
      if (duplicate.id !== socket.id) {
        const oldSocket = io.sockets.sockets.get(duplicate.id)
        oldSocket?.emit('kicked', '您已在其他标签页或设备登录')
        oldSocket?.disconnect(true)
      }
      io.to(roomId).emit('user_left', duplicate.id)
    }

    roomStore.cancelCleanup(roomId)
    const membershipToken = issuedToken ?? randomUUID()
    room.resumeTokens.set(clientId, membershipToken)
    if (
      replacingHost ||
      restoringHost ||
      (!pendingProtection && room.users.length === 0)
    ) {
      if (pendingProtection) {
        roomStore.cancelHostProtection(roomId)
      }
      if (!replacingHost && !restoringHost && room.hostMemberId !== clientId)
        resetMedia(room, null)
      room.hostId = socket.id
      room.hostMemberId = clientId
      io.to(roomId).emit('host_updated', socket.id)
    }

    const newUser: User = {
      id: socket.id,
      username: safeUsername,
      clientId,
      roomId,
    }

    roomStore.addMember(room, newUser)
    socket.join(roomId)

    socket.emit('room_joined', {
      roomId,
      roomName: room.name,
      hostId: room.hostId,
      history: room.messages,
      users: room.users,
      resumeToken: membershipToken,
      media: snapshotMedia(room),
    })

    socket.to(roomId).emit('user_joined', newUser)

    log(isReturning ? 'room.resumed' : 'room.joined', {
      room: logRef(room),
      member: memberNumber(room, clientId),
      host: room.hostId === socket.id,
      replaced: !!duplicate,
      members: room.users.length,
    })
    callback({ success: true, roomId })
  })

  socket.on('update_nickname', (nickname, callback) => {
    if (typeof callback !== 'function') return
    const room = roomStore.findRoomByUserSocketId(socket.id)
    const user = room?.users.find(member => member.id === socket.id)
    if (!room || !user) {
      callback({ success: false, code: 'not_connected', error: '房间尚未连接' })
      return
    }
    const name = normalizeNickname(nickname)
    if (!name) {
      callback({
        success: false,
        code: 'invalid_input',
        error: '昵称需为 1–12 个字符',
      })
      return
    }
    user.username = name
    io.to(room.id).emit('user_updated', user)
    callback({ success: true })
  })

  // --- 生成邀请 Token ---
  socket.on('generate_invite_token', (data, callback) => {
    if (typeof callback !== 'function') return
    const roomId = data?.roomId
    // 只有房内的用户可以生成 Token
    const room = findRoomByCode(roomId)
    if (!room || !room.users.some(u => u.id === socket.id)) {
      callback({ success: false, code: 'forbidden', error: '无权操作' })
      return
    }

    if (!room.password) {
      callback({ success: true })
      return
    }

    const token = generateToken(room.id)
    callback({ success: true, token })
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
    if (room.hostId !== socket.id) {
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
      // 获取用户 IP
      const targetIp =
        targetSocket.handshake.address ||
        targetSocket.handshake.headers['x-forwarded-for']

      room.bannedUsers.push({
        ip: Array.isArray(targetIp) ? targetIp[0] : targetIp || '',
        username: targetUser.username,
        clientId: targetUser.clientId,
        bannedAt: Date.now(),
      })

      if (targetUser.clientId) {
        room.bannedClients.add(targetUser.clientId)
        // 同时也从白名单移除
        room.resumeTokens.delete(targetUser.clientId)
      }

      // 通知被踢用户
      log('room.kicked', {
        room: logRef(room),
        member: memberNumber(room, targetUser.clientId),
      })
      targetSocket.emit('kicked', '您已被房主移出房间')
      // 强制断开连接
      targetSocket.disconnect(true)

      // Disconnect normally performs removal synchronously; use the same owner if it did not.
      leaveRoom(io, targetSocket)
    }

    callback({ success: true })
  })

  socket.on('leave_room', () => leaveRoom(io, socket, 'leave'))
  socket.on('disconnect', reason => leaveRoom(io, socket, reason))
}
