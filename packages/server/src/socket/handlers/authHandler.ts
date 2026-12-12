import { screening } from '../../admin/screening'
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

const reserved = new Set<string>()
const findRoomByCode = (code: string) =>
  typeof code === 'string' ? roomStore.getRoom(code.toUpperCase()) : undefined

export const registerAuthHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) => {
  // --- 创建房间 ---
  let creating = false
  socket.on('create_room', async (data, callback) => {
    if (typeof callback !== 'function') return
    if (creating)
      return callback({ success: false, code: 'busy', error: '正在建房' })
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
    while (roomStore.getRoom(roomId) || reserved.has(roomId))
      roomId = generateRoomId()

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

    const session = screening(newRoom)
    creating = true
    reserved.add(roomId)
    try {
      const pending = session.create()
      if (pending) await pending
    } catch {
      callback({
        success: false,
        code: 'storage_unavailable',
        error: '场次记录暂时无法保存，请稍后再建房',
      })
      return
    } finally {
      creating = false
      reserved.delete(roomId)
    }
    if (socket.disconnected || roomStore.isDraining()) {
      void session.end('empty')
      callback({ success: false, code: 'cancelled', error: '建房已取消' })
      return
    }
    leaveRoom(io, socket, true)
    roomStore.createRoom(newRoom)
    socket.join(roomId)

    socket.emit('room_joined', {
      sessionId: session.id,
      alias: session.alias(clientId),
      roomId,
      roomName: newRoom.name,
      hostId: newRoom.hostId,
      resumeToken,
      history: [],
      users: [newUser],
      media: newRoom.media,
    })

    callback({ success: true, roomId, sessionId: session.id })
  })

  // --- 加入房间 ---
  socket.on('join_room', (data, callback) => {
    if (typeof callback !== 'function') return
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
    const { roomId: code, password, token, clientId, resumeToken } = data
    if (creating)
      return callback({ success: false, code: 'busy', error: '正在建房' })
    const room = findRoomByCode(code)
    if (
      data.sessionId !== undefined &&
      (!room || screening(room).id !== data.sessionId)
    ) {
      callback({
        success: false,
        code: 'session_ended',
        error: '本场放映已结束。',
      })
      return
    }

    if (!room) {
      callback({ success: false, code: 'room_missing', error: '房间不存在' })
      return
    }

    const session = screening(room)
    if (session.closing)
      return callback({
        success: false,
        code: 'session_ended',
        error: '本场放映已结束。',
      })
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
      if (!verifyToken(token, session.id)) {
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
    if (previousRoom && previousRoom.id !== room.id) leaveRoom(io, socket, true)

    const replacingHost = duplicate?.id === room.hostId
    if (duplicate) {
      // 先移除被替换的记录，确保同步触发的 disconnect 不会重复移除成员。
      if (duplicate.id !== socket.id)
        endTransferOnLeave(io, room.id, duplicate.id)
      roomStore.removeMember(room, duplicate.id)
      session.leave(duplicate, false)
      if (duplicate.id !== socket.id) {
        const oldSocket = io.sockets.sockets.get(duplicate.id)
        oldSocket?.emit('kicked', '您已在其他标签页或设备登录', 'replaced')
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
    session.event(isReturning ? 'returned' : 'joined', clientId)
    if (room.hostId === socket.id) session.event('host', clientId)
    socket.join(roomId)

    socket.emit('room_joined', {
      sessionId: session.id,
      alias: session.alias(clientId),
      roomId,
      roomName: room.name,
      hostId: room.hostId,
      history: room.messages,
      users: room.users,
      resumeToken: membershipToken,
      media: snapshotMedia(room),
    })

    socket.to(roomId).emit('user_joined', newUser)

    callback({ success: true, roomId, sessionId: session.id })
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

    const token = generateToken(screening(room).id)
    callback({ success: true, token })
  })

  // --- 踢人 (Kick User) ---
  socket.on('kick_user', (data, callback) => {
    if (typeof callback !== 'function') return
    const targetUserId = data?.targetUserId
    const room = roomStore.findRoomByUserSocketId(socket.id)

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
      targetSocket.emit('kicked', '您已被房主移出房间', 'removed')
      // 强制断开连接
      targetSocket.disconnect(true)

      // Disconnect normally performs removal synchronously; use the same owner if it did not.
      leaveRoom(io, targetSocket)
    }

    callback({ success: true })
  })

  socket.on('leave_room', () => leaveRoom(io, socket, true))
  socket.on('disconnect', () => leaveRoom(io, socket))
}
