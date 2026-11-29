import { randomUUID } from 'node:crypto'
import { Server, Socket } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  User,
  RoomState,
} from '@local-party/shared/src/types'
import { endTransferOnLeave } from './p2pHandler'
import { roomStore } from '../../state/roomStore'
import { generateRoomId } from '../../utils/idGenerator'
import { hostTransferTimers } from '../../state/transferState'
import { MAX_USERNAME_LEN } from '../../utils/socketHelpers'
import { generateToken, verifyToken } from '../../utils/token'

const findRoomByCode = (code: string) =>
  typeof code === 'string' ? roomStore.getRoom(code.toUpperCase()) : undefined

export const registerAuthHandlers = (
  io: Server<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
) => {
  // --- 创建房间 ---
  socket.on(
    'create_room',
    ({ roomName, username, password, clientId }, callback) => {
      // 校验密码格式：必须为4位数字（如果有设置）
      if (password && !/^\d{4}$/.test(password)) {
        if (callback) callback({ success: false, error: '密码必须是4位数字' })
        return
      }

      const safeUsername = username.substring(0, MAX_USERNAME_LEN)
      let roomId = generateRoomId()
      while (roomStore.getRoom(roomId)) roomId = generateRoomId()

      const newUser: User = {
        id: socket.id,
        username: safeUsername,
        clientId, // Store clientId
        roomId,
      }

      const resumeToken = randomUUID()
      const newRoom: RoomState = {
        id: roomId,
        name: roomName.trim().substring(0, 30) || `${safeUsername}的房间`,
        password,
        hostId: socket.id,
        users: [newUser],
        messages: [],
        bannedUsers: [],
        resumeTokens: new Map([[clientId, resumeToken]]),
        bannedClients: new Set(),
      }

      leaveCurrentRoom()
      roomStore.createRoom(newRoom)
      socket.join(roomId)

      socket.emit('room_joined', {
        roomId,
        roomName: newRoom.name,
        hostId: newRoom.hostId,
        resumeToken,
        history: [],
        users: [newUser],
      })

      console.log(`[Create] Room:${roomId} created by ${safeUsername}`)
      if (callback) callback({ success: true, roomId })
    },
  )

  // --- 加入房间 ---
  socket.on(
    'join_room',
    (
      { roomId: code, username, password, token, clientId, resumeToken },
      callback,
    ) => {
      const room = findRoomByCode(code)

      if (!room) {
        if (callback) callback({ success: false, error: '房间不存在' })
        return
      }

      const roomId = room.id
      const issuedToken = room.resumeTokens.get(clientId)
      const isReturning = !!issuedToken && resumeToken === issuedToken
      // --- 黑名单检查 (Ban Check) ---
      // 1. Check Client ID (Strong Ban)
      if (room.bannedClients && room.bannedClients.has(clientId)) {
        if (callback)
          callback({ success: false, error: '您已被禁止进入此房间' })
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
            record.username === username ||
            record.clientId === clientId,
        )
        if (ban) {
          const remaining = Math.ceil(
            (BAN_DURATION - (now - ban.bannedAt)) / 60000,
          )
          callback?.({
            success: false,
            error: `您已被移出房间，请等待 ${remaining} 分钟后重试`,
          })
          return
        }
      }
      if (issuedToken && !isReturning) {
        callback?.({ success: false, error: '无法恢复原成员身份' })
        return
      }
      if (room.password && !isReturning && room.password !== password) {
        if (!token) {
          callback?.({
            success: false,
            error: password ? '密码错误' : '请输入房间密码',
          })
          return
        }
        if (!verifyToken(token, roomId)) {
          callback?.({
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
      if (!duplicate && room.users.length >= 2) {
        callback?.({ success: false, error: '房间已满 (上限2人)' })
        return
      }

      if (
        !duplicate &&
        pendingProtection &&
        !restoringHost &&
        room.users.length === 1
      ) {
        callback?.({ success: false, error: '房主正在重连，请稍后再试' })
        return
      }
      const previousRoom = roomStore.findRoomByUserSocketId(socket.id)
      if (previousRoom && previousRoom.id !== room.id) leaveCurrentRoom()

      const replacingHost = duplicate?.id === room.hostId
      if (duplicate) {
        // 先移除被替换的记录，确保同步触发的 disconnect 不会重复移除成员。
        if (duplicate.id !== socket.id)
          endTransferOnLeave(io, room.id, duplicate.id)
        room.users = room.users.filter(user => user.id !== duplicate.id)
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
          clearTimeout(pendingProtection.timer)
          hostTransferTimers.delete(roomId)
        }
        room.hostId = socket.id
        io.to(roomId).emit('host_updated', socket.id)
      }

      const safeUsername = username.substring(0, MAX_USERNAME_LEN)
      const newUser: User = {
        id: socket.id,
        username: safeUsername,
        clientId,
        roomId,
      }

      room.users.push(newUser)
      socket.join(roomId)

      socket.emit('room_joined', {
        roomId,
        roomName: room.name,
        hostId: room.hostId,
        history: room.messages,
        users: room.users,
        resumeToken: membershipToken,
        hostFile: room.hostFile,
        currentStatus: room.playback && {
          type: room.playback.type,
          timestamp:
            room.playback.timestamp +
            (room.playback.type === 'play'
              ? (Date.now() - room.playback.recordedAt) / 1000
              : 0),
        },
      })

      // 如果房间已有字幕，同步给新用户
      if (room.subtitle) {
        socket.emit('subtitle_synced', room.subtitle)
      }

      socket.to(roomId).emit('user_joined', newUser)

      console.log(
        `[Join] ${safeUsername} joined Room:${roomId}. Total: ${room.users.length}`,
      )
      if (callback) callback({ success: true, roomId })
    },
  )

  socket.on('update_nickname', (nickname, callback) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    const user = room?.users.find(member => member.id === socket.id)
    if (!room || !user) {
      callback?.({ success: false, error: '房间尚未连接' })
      return
    }
    const name = typeof nickname === 'string' ? nickname.trim() : ''
    if (!name || name.length > MAX_USERNAME_LEN) {
      callback?.({ success: false, error: '昵称需为 1–12 个字符' })
      return
    }
    user.username = name
    io.to(room.id).emit('user_updated', user)
    callback?.({ success: true })
  })

  // --- 生成邀请 Token ---
  socket.on('generate_invite_token', ({ roomId }, callback) => {
    // 只有房内的用户可以生成 Token
    const room = findRoomByCode(roomId)
    if (!room || !room.users.some(u => u.id === socket.id)) {
      if (callback) callback({ success: false, error: '无权操作' })
      return
    }

    if (!room.password) {
      if (callback) callback({ success: true })
      return
    }

    const token = generateToken(room.id)
    if (callback) callback({ success: true, token })
  })

  // --- 踢人 (Kick User) ---
  socket.on('kick_user', ({ targetUserId }, callback) => {
    const room = roomStore.findRoomByUserSocketId(socket.id)

    // 1. 验证房间存在
    if (!room) {
      if (callback) callback({ success: false, error: '房间不存在' })
      return
    }

    // 2. 验证是否为房主
    if (room.hostId !== socket.id) {
      if (callback)
        callback({ success: false, error: '权限不足：只有房主可以踢人' })
      return
    }

    // 3. 验证目标用户是否存在且不是自己
    const targetUser = room.users.find(u => u.id === targetUserId)
    if (!targetUser) {
      if (callback) callback({ success: false, error: '目标用户不存在' })
      return
    }
    if (targetUserId === socket.id) {
      if (callback) callback({ success: false, error: '不能踢自己' })
      return
    }

    // 4. 执行踢人逻辑
    const targetSocket = io.sockets.sockets.get(targetUserId)
    if (targetSocket) {
      // 获取用户 IP
      const targetIp =
        targetSocket.handshake.address ||
        targetSocket.handshake.headers['x-forwarded-for']

      // 加入 IP 黑名单 (Legacy)
      if (!room.bannedUsers) {
        room.bannedUsers = []
      }
      room.bannedUsers.push({
        ip: Array.isArray(targetIp) ? targetIp[0] : targetIp || '',
        username: targetUser.username,
        clientId: targetUser.clientId, // Store ID
        bannedAt: Date.now(),
      })

      // 加入 Client ID 黑名单 (Strong Ban)
      if (!room.bannedClients) room.bannedClients = new Set()
      if (targetUser.clientId) {
        room.bannedClients.add(targetUser.clientId)
        // 同时也从白名单移除
        room.resumeTokens.delete(targetUser.clientId)
      }

      // 通知被踢用户
      targetSocket.emit('kicked', '您已被房主移出房间')
      // 强制断开连接
      targetSocket.disconnect(true)

      // 查找并断开该 ClientID 下的所有连接 (防止多标签页苟活)
      if (targetUser.clientId) {
        for (const user of room.users) {
          if (
            user.clientId === targetUser.clientId &&
            user.id !== targetUserId
          ) {
            const otherSocket = io.sockets.sockets.get(user.id)
            if (otherSocket) {
              otherSocket.emit('kicked', '您已被房主移出房间')
              otherSocket.disconnect(true)
            }
          }
        }
        // 清理 users 列表 (虽然 disconnect 会触发 user_left，但主动清理更保险)
        room.users = room.users.filter(u => u.clientId !== targetUser.clientId)
      }
    }

    console.log(
      `[Kick] ${room.users.find(u => u.id === socket.id)?.username} kicked ${targetUser.username} from Room:${room.id}`,
    )

    if (callback) callback({ success: true })
  })

  // --- 断开连接 ---
  function leaveCurrentRoom() {
    const room = roomStore.findRoomByUserSocketId(socket.id)
    if (room) {
      const userIndex = room.users.findIndex(u => u.id === socket.id)
      if (userIndex === -1) return

      const username = room.users[userIndex].username
      const clientId = room.users[userIndex].clientId // Get clientId
      const isHost = room.hostId === socket.id

      endTransferOnLeave(io, room.id, socket.id)
      room.users.splice(userIndex, 1)
      socket.leave(room.id)
      io.to(room.id).emit('user_left', socket.id)
      console.log(`[Left] ${username} left Room:${room.id}`)

      if (isHost) {
        // 房主离开：启动保护机制
        console.log(`[Host Left] 房主 ${username} 离开，启动 5秒 保护倒计时...`)

        const timer = setTimeout(() => {
          // 再次检查房间状态（防止闭包引用过期，重新获取）
          const currentRoom = roomStore.getRoom(room.id)
          if (!currentRoom) return

          // 确认保护期已过且房主确实不在
          if (hostTransferTimers.has(room.id)) {
            hostTransferTimers.delete(room.id)

            // 再次检查是否真的没房主了 (防止快速重连已经恢复了)
            if (
              currentRoom.hostId !== socket.id &&
              currentRoom.users.some(u => u.id === currentRoom.hostId)
            ) {
              return // Host already recovered or transferred
            }

            if (currentRoom.users.length > 0) {
              const newHost = currentRoom.users[0]
              currentRoom.hostId = newHost.id
              const hadHostFile = Boolean(currentRoom.hostFile)
              currentRoom.hostFile = undefined
              currentRoom.playback = undefined
              io.to(currentRoom.id).emit('host_updated', newHost.id)
              if (hadHostFile)
                io.to(currentRoom.id).emit('host_video_changed', null)

              const sysMsg = {
                id: Date.now().toString(),
                type: 'system' as const,
                userId: 'system',
                username: 'System',
                content: `房主已移交给 ${newHost.username}`,
                timestamp: Date.now(),
              }
              io.to(currentRoom.id).emit('receive_message', sysMsg)
              console.log(
                `[Host Transfer] Timeout reached. New host: ${newHost.username}`,
              )
            } else {
              // 房间空了，清理
              roomStore.scheduleCleanup(currentRoom.id)
              console.log(
                `[Grace] Room:${currentRoom.id} is empty. Cleanup scheduled.`,
              )
            }
          }
        }, 5000)

        hostTransferTimers.set(room.id, {
          timer,
          expectedHostClientId: clientId, // Store ClientID for safe recovery
        })
      } else {
        // 非房主离开：常规处理
        if (room.users.length === 0) {
          roomStore.scheduleCleanup(room.id)
          console.log(
            `[Grace] Room:${room.id} is now empty. Grace period started.`,
          )
        }
      }
    }
  }

  socket.on('leave_room', leaveCurrentRoom)
  socket.on('disconnect', leaveCurrentRoom)
}
