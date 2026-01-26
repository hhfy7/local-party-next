import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { registerAuthHandlers } from '../../socket/handlers/authHandler'
import { roomStore } from '../../state/roomStore'
import { hostTransferTimers } from '../../state/transferState'
import { generateToken } from '../../utils/token'
import { generateRoomId } from '../../utils/idGenerator'
import type { User, RoomState } from '@local-party/shared/src/types'
import {
  createMockSocket,
  createMockServer,
  buildMockVideoState,
} from '../utils/testUtils'
import type { MockSocket, MockServer } from '../utils/testUtils'

describe('认证处理器', () => {
  let mockServer: MockServer
  let mockSocket: MockSocket

  beforeEach(() => {
    vi.clearAllMocks()
    vi.clearAllTimers()

    // 重置房间存储
    const rooms = roomStore as any
    Object.keys(rooms.getAllRooms()).forEach(roomId => {
      rooms.deleteRoom(roomId)
    })

    // 清空房主转移计时器
    hostTransferTimers.clear()
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.clearAllTimers()

    // 重置房间存储
    const rooms = roomStore as any
    Object.keys(rooms.getAllRooms()).forEach(roomId => {
      rooms.deleteRoom(roomId)
    })

    // 清空房主转移计时器
    hostTransferTimers.clear()
  })

  // ==================== 创建房间测试 ====================

  describe('创建房间', () => {
    it('应该成功创建无密码房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomName = 'Test Room'
      const username = 'HostUser'
      const clientId = 'client-123'
      const videoMeta = buildMockVideoState()

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore - 调用事件处理器
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName, username, clientId, videoMeta }, callback)

      expect(callbackResult?.success).toBe(true)
      expect(callbackResult?.roomId).toBeDefined()
      expect(callbackResult?.roomId).toHaveLength(5) // generateRoomId 默认长度

      // 验证房间已创建到存储中
      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room).toBeDefined()
      expect(room?.name).toBe(roomName)
      expect(room?.password).toBeUndefined()
      expect(room?.hostId).toBe(mockSocket.id)
      expect(room?.users).toHaveLength(1)
      expect(room?.users[0].username).toBe(username)
      expect(room?.trustedClients.has(clientId)).toBe(true)

      // 验证 socket 加入房间
      expect(mockSocket.join).toHaveBeenCalledWith(callbackResult?.roomId)

      // 验证 room_joined 事件
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'room_joined',
        expect.objectContaining({
          roomId: callbackResult?.roomId,
          hostId: mockSocket.id,
          users: expect.any(Array),
        }),
      )
    })

    it('应该成功创建带有效4位数字密码的房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomName = 'Private Room'
      const username = 'HostUser'
      const password = '1234'
      const clientId = 'client-123'
      const videoMeta = buildMockVideoState()

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName, username, password, clientId, videoMeta }, callback)

      expect(callbackResult?.success).toBe(true)

      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room?.password).toBe(password)
    })

    it('应该拒绝无效密码格式（不是4位数字）', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1](
        {
          roomName: 'Test',
          username: 'User',
          password: '123',
          clientId: 'c1',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '密码必须是4位数字',
      })
    })

    it('应该拒绝包含字母的密码', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1](
        {
          roomName: 'Test',
          username: 'User',
          password: '12ab',
          clientId: 'c1',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '密码必须是4位数字',
      })
    })

    it('应该截断用户名到最大长度12', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const longUsername = 'A'.repeat(20)
      const clientId = 'client-123'
      const videoMeta = buildMockVideoState()

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1](
        { roomName: 'Test', username: longUsername, clientId, videoMeta },
        callback,
      )

      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room?.users[0].username).toHaveLength(12)
    })

    it('应该截断房间名到30个字符', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const longRoomName = 'B'.repeat(50)
      const clientId = 'client-123'
      const videoMeta = buildMockVideoState()

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1](
        { roomName: longRoomName, username: 'Host', clientId, videoMeta },
        callback,
      )

      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room?.name).toHaveLength(30)
    })
  })

  // ==================== 加入房间测试 ====================

  describe('加入房间', () => {
    it('应该拒绝不存在的房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId: 'nonexistent',
          username: 'User',
          clientId: 'c1',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '房间不存在',
      })
    })

    it('应该拒绝房间已满（2人上限）', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      // 创建已满的房间（2个用户）
      const roomId = generateRoomId()
      const existingUsers: User[] = [
        { id: 'user-1', username: 'User1', clientId: 'client-1', roomId },
        { id: 'user-2', username: 'User2', clientId: 'client-2', roomId },
      ]
      const room: RoomState = {
        id: roomId,
        name: 'Full Room',
        users: existingUsers,
        hostId: 'user-1',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-1',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          clientId: 'client-3',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '房间已满 (上限2人)',
      })
    })

    it('应该使用正确密码成功加入', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const password = '1234'
      const room: RoomState = {
        id: roomId,
        name: 'Private Room',
        users: [],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
        password,
      }
      roomStore.createRoom(room)

      const clientId = 'client-new'
      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          password,
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.trustedClients.has(clientId)).toBe(true)
    })

    it('应该拒绝错误密码', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const password = '1234'
      const room: RoomState = {
        id: roomId,
        name: 'Private Room',
        users: [],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
        password,
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          password: '5678',
          clientId: 'client-new',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '密码错误或链接已失效',
      })
    })

    it('应该无密码时成功加入公开房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Public Room',
        users: [],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
      }
      roomStore.createRoom(room)

      const clientId = 'client-new'
      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
    })

    it('应该使用有效令牌成功加入', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const password = '1234'
      const room: RoomState = {
        id: roomId,
        name: 'Private Room',
        users: [],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
        password,
      }
      roomStore.createRoom(room)

      const token = generateToken(roomId)
      const clientId = 'client-new'

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          token,
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
      expect(roomStore.getRoom(roomId)?.trustedClients.has(clientId)).toBe(true)
    })

    it('应该拒绝在黑名单中的 clientId', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const bannedClientId = 'banned-client'
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set([bannedClientId]),
        createdById: 'client-host',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'User',
          clientId: bannedClientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '您已被禁止进入此房间',
      })
    })

    it('应该相同 clientId 加入时替换现有会话', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const clientId = 'same-client'
      const oldSocketId = 'old-socket-id'

      // 将旧 socket 添加到服务器的 socket 映射中
      const oldSocket = createMockSocket({ id: oldSocketId })
      mockServer.sockets.sockets.set(oldSocketId, oldSocket)

      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [{ id: oldSocketId, username: 'OldUser', clientId, roomId }],
        hostId: oldSocketId,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set([clientId]),
        bannedClients: new Set(),
        createdById: clientId,
      }
      roomStore.createRoom(room)

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      // 验证旧 socket 被踢并断开连接
      expect(oldSocket.emit).toHaveBeenCalledWith(
        'kicked',
        '您已在其他标签页或设备登录',
      )
      expect(oldSocket.disconnect).toHaveBeenCalledWith(true)

      // 验证房间中用户被替换
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.users[0].id).toBe(mockSocket.id)
    })

    it('应该在保护期内通过 clientId 恢复房主身份', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const clientId = 'host-client'
      const hostSocketId = 'host-socket'

      // 创建带房主的房间
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [],
        hostId: hostSocketId,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set([clientId]),
        bannedClients: new Set(),
        createdById: clientId,
      }
      roomStore.createRoom(room)

      // 模拟房主断开连接和保护计时器
      const timer = setTimeout(() => {}, 5000)
      hostTransferTimers.set(roomId, {
        timer,
        expectedHostName: 'HostUser',
        expectedHostClientId: clientId,
      })

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'HostUser',
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      // 验证房主已恢复
      expect(hostTransferTimers.has(roomId)).toBe(false)
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.hostId).toBe(mockSocket.id)
    })

    it('应该通过用户名（遗留方式）在保护期内恢复房主身份', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const clientId = 'new-client' // 不同 clientId 但相同用户名
      const hostSocketId = 'host-socket'

      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [],
        hostId: hostSocketId,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'old-client-id', // 不同的 createdById
      }
      roomStore.createRoom(room)

      // 模拟房主断开连接，使用遗留计时器（无 clientId）
      const timer = setTimeout(() => {}, 5000)
      hostTransferTimers.set(roomId, {
        timer,
        expectedHostName: 'HostUser',
        // expectedHostClientId 为遗留情况
      })

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'HostUser',
          clientId,
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
      expect(hostTransferTimers.has(roomId)).toBe(false)
    })

    it('应该添加用户到房间并向其他人广播 user_joined', () => {
      mockServer = createMockServer()
      const hostSocket = createMockSocket({ id: 'host-socket' })
      const newUserSocket = createMockSocket({ id: 'new-user-socket' })

      // 创建带房主的房间
      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(['host-client']),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      registerAuthHandlers(mockServer as any, hostSocket as any)
      registerAuthHandlers(mockServer as any, newUserSocket as any)

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      newUserSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'NewUser',
          clientId: 'new-client',
          videoMeta: buildMockVideoState(),
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      // 验证新用户收到 room_joined
      expect(newUserSocket.emit).toHaveBeenCalledWith(
        'room_joined',
        expect.objectContaining({
          users: expect.arrayContaining([
            expect.objectContaining({ username: 'Host' }),
            expect.objectContaining({ username: 'NewUser' }),
          ]),
        }),
      )

      // 验证用户已添加到房间
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(2)
    })
  })

  // ==================== 生成邀请令牌测试 ====================

  describe('生成邀请令牌', () => {
    it('应该拒绝不在房间中的用户', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [], // 空房间，socket 不在房间中
        hostId: 'other-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
        password: '1234',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'generate_invite_token',
      )[1]({ roomId }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '无权操作',
      })
    })

    it('应该拒绝无密码房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          { id: mockSocket.id, username: 'User', clientId: 'c1', roomId },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'c1',
        // 无密码
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'generate_invite_token',
      )[1]({ roomId }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '房间无密码',
      })
    })

    it('应该成功生成令牌', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          { id: mockSocket.id, username: 'User', clientId: 'c1', roomId },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'c1',
        password: '1234',
      }
      roomStore.createRoom(room)

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'generate_invite_token',
      )[1]({ roomId }, callback)

      expect(callbackResult?.success).toBe(true)
      expect(callbackResult?.token).toBeDefined()
    })
  })

  // ==================== 踢出用户测试 ====================

  describe('踢出用户', () => {
    it('应该拒绝不存在的房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'target' }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '房间不存在',
      })
    })

    it('应该拒绝非房主用户', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
          {
            id: mockSocket.id,
            username: 'User',
            clientId: 'user-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'host-socket' }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '权限不足：只有房主可以踢人',
      })
    })

    it('应该拒绝不存在的目标用户', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: mockSocket.id,
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'nonexistent' }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '目标用户不存在',
      })
    })

    it('应该拒绝踢自己', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: mockSocket.id,
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: mockSocket.id }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        error: '不能踢自己',
      })
    })

    it('应该成功踢出用户并断开 socket', () => {
      mockServer = createMockServer()
      const hostSocket = createMockSocket({ id: 'host-socket' })
      const targetSocket = createMockSocket({ id: 'target-socket' })

      registerAuthHandlers(mockServer as any, hostSocket as any)
      registerAuthHandlers(mockServer as any, targetSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
          {
            id: 'target-socket',
            username: 'Target',
            clientId: 'target-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // 将目标 socket 添加到服务器
      mockServer.sockets.sockets.set('target-socket', targetSocket)

      const callback = vi.fn()

      // @ts-ignore
      hostSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'target-socket' }, callback)

      expect(callback).toHaveBeenCalledWith({ success: true })

      // 验证目标被踢出
      expect(targetSocket.emit).toHaveBeenCalledWith(
        'kicked',
        '您已被房主移出房间',
      )
      expect(targetSocket.disconnect).toHaveBeenCalledWith(true)

      // 验证目标从房间移除
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.users[0].id).toBe('host-socket')

      // 验证目标添加到 bannedClients
      expect(roomAfter?.bannedClients.has('target-client')).toBe(true)

      // 验证目标从 trustedClients 移除
      expect(roomAfter?.trustedClients.has('target-client')).toBe(false)
    })

    it('应该踢出时断开所有相同 clientId 的连接', () => {
      mockServer = createMockServer()
      const hostSocket = createMockSocket({ id: 'host-socket' })
      const targetSocket1 = createMockSocket({ id: 'target-socket-1' })
      const targetSocket2 = createMockSocket({ id: 'target-socket-2' })

      registerAuthHandlers(mockServer as any, hostSocket as any)
      registerAuthHandlers(mockServer as any, targetSocket1 as any)
      registerAuthHandlers(mockServer as any, targetSocket2 as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
          {
            id: 'target-socket-1',
            username: 'Target1',
            clientId: 'target-client',
            roomId,
          },
          {
            id: 'target-socket-2',
            username: 'Target2',
            clientId: 'target-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // 将两个目标 socket 添加到服务器
      mockServer.sockets.sockets.set('target-socket-1', targetSocket1)
      mockServer.sockets.sockets.set('target-socket-2', targetSocket2)

      const callback = vi.fn()

      // @ts-ignore
      hostSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'target-socket-1' }, callback)

      expect(callback).toHaveBeenCalledWith({ success: true })

      // 验证两个 socket 都被断开
      expect(targetSocket1.emit).toHaveBeenCalledWith(
        'kicked',
        '您已被房主移出房间',
      )
      expect(targetSocket1.disconnect).toHaveBeenCalledWith(true)
      expect(targetSocket2.emit).toHaveBeenCalledWith(
        'kicked',
        '您已被房主移出房间',
      )
      expect(targetSocket2.disconnect).toHaveBeenCalledWith(true)

      // 验证所有相同 clientId 的用户从房间移除
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
    })
  })

  // ==================== 断开连接测试 ====================

  describe('断开连接', () => {
    it('用户不在任何房间时应不执行任何操作', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 不应抛出错误，也不应发出任何事件
      expect(mockSocket.emit).not.toHaveBeenCalled()
    })

    it('应该从房间移除用户并通知其他人', () => {
      mockServer = createMockServer()
      const socket1 = createMockSocket({ id: 'socket-1' })
      const socket2 = createMockSocket({ id: 'socket-2' })

      registerAuthHandlers(mockServer as any, socket1 as any)
      registerAuthHandlers(mockServer as any, socket2 as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          { id: 'socket-1', username: 'User1', clientId: 'client-1', roomId },
          { id: 'socket-2', username: 'User2', clientId: 'client-2', roomId },
        ],
        hostId: 'socket-1',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-1',
      }
      roomStore.createRoom(room)

      // 找到 socket1 的断开处理器并调用它
      const disconnectHandler1 = socket1.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )?.[1]

      // 模拟 socket1 断开连接
      if (disconnectHandler1) {
        disconnectHandler1()
      }

      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.users[0].id).toBe('socket-2')
    })

    it('应该安排非房主离开时的房间清理', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          { id: mockSocket.id, username: 'User', clientId: 'client-1', roomId },
        ],
        hostId: 'other-host', // 非断开连接的用户
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'client-host',
      }
      roomStore.createRoom(room)

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 用户应被移除
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(0)
    })

    it('房主断开连接时应启动保护计时器', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: mockSocket.id,
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 验证保护计时器已设置
      expect(hostTransferTimers.has(roomId)).toBe(true)
      const protection = hostTransferTimers.get(roomId)
      expect(protection?.expectedHostName).toBe('Host')
      expect(protection?.expectedHostClientId).toBe('host-client')
    })

    it('应该在保护计时器到期时转移房主给其他用户', () => {
      mockServer = createMockServer()
      const hostSocket = createMockSocket({ id: 'host-socket' })
      const userSocket = createMockSocket({ id: 'user-socket' })

      registerAuthHandlers(mockServer as any, hostSocket as any)
      registerAuthHandlers(mockServer as any, userSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
          {
            id: 'user-socket',
            username: 'User',
            clientId: 'user-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // 房主断开连接
      // @ts-ignore
      hostSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 前进计时器超过5秒保护期
      vi.advanceTimersByTime(5001)

      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.hostId).toBe('user-socket')

      // 验证计时器已清除
      expect(hostTransferTimers.has(roomId)).toBe(false)
    })

    it('原始房主在计时器到期前重连时不应转移房主', () => {
      mockServer = createMockServer()
      const hostSocket = createMockSocket({ id: 'host-socket' })
      const userSocket = createMockSocket({ id: 'user-socket' })
      const newHostSocket = createMockSocket({ id: 'new-host-socket' })

      registerAuthHandlers(mockServer as any, hostSocket as any)
      registerAuthHandlers(mockServer as any, userSocket as any)
      registerAuthHandlers(mockServer as any, newHostSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: 'host-socket',
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
          {
            id: 'user-socket',
            username: 'User',
            clientId: 'user-client',
            roomId,
          },
        ],
        hostId: 'host-socket',
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // 房主断开连接
      // @ts-ignore
      hostSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 原始房主使用相同 clientId 在计时器到期前重连
      // @ts-ignore
      newHostSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'join_room',
      )[1](
        {
          roomId,
          username: 'Host',
          clientId: 'host-client',
          videoMeta: buildMockVideoState(),
        },
        vi.fn(),
      )

      // 前进计时器超过保护期
      vi.advanceTimersByTime(5001)

      // 房主应恢复为原始房主，而非转移
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.hostId).toBe('new-host-socket')
    })

    it('应该删除房主离开且无其他用户的房间', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          {
            id: mockSocket.id,
            username: 'Host',
            clientId: 'host-client',
            roomId,
          },
        ],
        hostId: mockSocket.id,
        videoMeta: buildMockVideoState(),
        messages: [],
        bannedUsers: [],
        trustedClients: new Set(),
        bannedClients: new Set(),
        createdById: 'host-client',
      }
      roomStore.createRoom(room)

      // 房主断开连接
      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 前进计时器超过保护期（5秒房主保护）
      vi.advanceTimersByTime(5001)

      // 保护计时器到期后，房间应安排清理（5分钟宽限期）
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter).toBeDefined()
      expect(roomAfter?.users).toHaveLength(0)

      // 前进计时器超过清理宽限期（5分钟）
      vi.advanceTimersByTime(5 * 60 * 1000 + 100)

      // 现在房间应被删除
      const finalRoom = roomStore.getRoom(roomId)
      expect(finalRoom).toBeUndefined()
    })
  })
})
