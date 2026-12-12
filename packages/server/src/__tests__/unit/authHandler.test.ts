import { screening } from '../../admin/screening'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { registerAuthHandlers } from '../../socket/handlers/authHandler'
import { roomStore } from '../../state/roomStore'
import { hostTransferTimers } from '../../state/roomStore'
import { generateToken, verifyToken } from '../../utils/token'
import { generateRoomId } from '../../utils/idGenerator'
import { emptyMedia, type User } from '@local-party/shared'
import type { RoomState } from '../../state/RoomState'
import {
  buildMockRoom,
  createMockSocket,
  createMockServer,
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

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore - 调用事件处理器
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName, username, clientId }, callback)

      expect(callbackResult?.success).toBe(true)
      expect(callbackResult?.roomId).toBeDefined()
      expect(callbackResult?.sessionId).toMatch(/^[a-f0-9]{20}$/)
      expect(callbackResult?.roomId).toMatch(/^[A-Z0-9]{5}$/)

      // 验证房间已创建到存储中
      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room).toBeDefined()
      expect(room?.name).toBe(roomName)
      expect(room?.password).toBeUndefined()
      expect(room?.hostId).toBe(mockSocket.id)
      expect(room?.users).toHaveLength(1)
      expect(room?.users[0].username).toBe(username)
      expect(room?.resumeTokens.has(clientId)).toBe(true)

      // 验证 socket 加入房间
      expect(mockSocket.join).toHaveBeenCalledWith(callbackResult?.roomId)

      // 验证 room_joined 事件
      expect(mockSocket.emit).toHaveBeenCalledWith(
        'room_joined',
        expect.objectContaining({
          roomId: callbackResult?.roomId,
          sessionId: callbackResult?.sessionId,
          roomName,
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

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName, username, password, clientId }, callback)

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
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'invalid_password',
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
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'invalid_password',
        error: '密码必须是4位数字',
      })
    })

    it('应该截断用户名到最大长度12', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const longUsername = 'A'.repeat(20)
      const clientId = 'client-123'

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName: 'Test', username: longUsername, clientId }, callback)

      const room = roomStore.getRoom(callbackResult!.roomId)
      expect(room?.users[0].username).toHaveLength(12)
    })

    it('应该截断房间名到30个字符', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()

      registerAuthHandlers(mockServer as any, mockSocket as any)

      const longRoomName = 'B'.repeat(50)
      const clientId = 'client-123'

      let callbackResult: any = null
      const callback = (result: any) => {
        callbackResult = result
      }

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'create_room',
      )[1]({ roomName: longRoomName, username: 'Host', clientId }, callback)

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
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'room_missing',
        error: '房间不存在',
      })
    })

    it('应该拒绝房间已满（7人上限）', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      // 创建已满的房间（7个用户）
      const roomId = generateRoomId()
      const existingUsers: User[] = Array.from({ length: 7 }, (_, i) => ({
        id: `user-${i + 1}`,
        username: `User${i + 1}`,
        clientId: `client-${i + 1}`,
        roomId,
      }))
      const room: RoomState = {
        id: roomId,
        name: 'Full Room',
        users: existingUsers,
        hostId: 'user-1',
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
          clientId: 'client-9',
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'room_full',
        error: '房间已满 (上限7人)',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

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
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.resumeTokens.has(clientId)).toBe(true)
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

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
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'wrong_password',
        error: '密码错误',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
    })

    it('应该使用有效令牌成功加入', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = 'AB12C'
      const password = '1234'
      const room: RoomState = {
        id: roomId,
        name: 'Private Room',
        users: [],
        hostId: 'host-socket',
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

        password,
      }
      roomStore.createRoom(room)

      const token = generateToken(screening(room).id)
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
          roomId: 'aB12c',
          username: 'NewUser',
          token,
          clientId,
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
      expect(callbackResult?.roomId).toBe(roomId)
      expect(mockSocket.join).toHaveBeenCalledWith(roomId)
      expect(roomStore.getRoom(roomId)?.resumeTokens.has(clientId)).toBe(true)
    })

    it('免密邀请在三分钟到期时返回可改用密码的错误', () => {
      const room = buildMockRoom({ id: 'AB12C', password: '1234' })
      roomStore.createRoom(room)
      const guest = createMockSocket()
      registerAuthHandlers(
        createMockServer() as unknown as Parameters<
          typeof registerAuthHandlers
        >[0],
        guest as unknown as Parameters<typeof registerAuthHandlers>[1],
      )
      const token = generateToken(screening(room).id)
      vi.advanceTimersByTime(179_999)
      expect(verifyToken(token, screening(room).id)).toBe(true)
      vi.advanceTimersByTime(1)
      const join = guest.on.mock.calls.find(
        ([name]) => name === 'join_room',
      )?.[1]
      const ack = vi.fn()
      const member = { roomId: room.id, username: '成员', clientId: 'guest' }
      join({ ...member, token }, ack)
      expect(ack).toHaveBeenLastCalledWith(
        expect.objectContaining({ success: false, code: 'invalid_invite' }),
      )
      expect(room.users).toHaveLength(0)
      join({ ...member, password: '1234' }, ack)
      expect(ack).toHaveBeenLastCalledWith({
        success: true,
        roomId: room.id,
        sessionId: screening(room).id,
      })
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set([bannedClientId]),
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
        },
        callback,
      )

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'banned',
        error: '您已被禁止进入此房间',
      })
    })

    it('持有恢复凭据的新标签页只替换自己，保留另一位成员', () => {
      mockServer = createMockServer()
      mockSocket = createMockSocket()
      registerAuthHandlers(mockServer as any, mockSocket as any)

      const roomId = generateRoomId()
      const clientId = 'same-client'
      const oldSocketId = 'old-socket-id'

      // 将旧 socket 添加到服务器的 socket 映射中
      const oldSocket = createMockSocket({ id: oldSocketId })
      mockServer.sockets.sockets.set(oldSocketId, oldSocket)

      registerAuthHandlers(
        mockServer as unknown as Parameters<typeof registerAuthHandlers>[0],
        oldSocket as unknown as Parameters<typeof registerAuthHandlers>[1],
      )
      oldSocket.disconnect.mockImplementation(() =>
        oldSocket.on.mock.calls.find(
          ([event]) => event === 'disconnect',
        )?.[1](),
      )
      const peer = {
        id: 'peer',
        username: 'Peer',
        clientId: 'peer-client',
        roomId,
      }

      const room: RoomState = {
        id: roomId,
        name: 'Room',
        users: [
          { id: oldSocketId, username: 'OldUser', clientId, roomId },
          peer,
        ],
        hostId: oldSocketId,
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map([[clientId, 'resume-key']]),
        bannedClients: new Set(),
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
          resumeToken: 'resume-key',
          clientId,
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      // 验证旧 socket 被踢并断开连接
      expect(oldSocket.emit).toHaveBeenCalledWith(
        'kicked',
        '您已在其他标签页或设备登录',
        'replaced',
      )
      expect(oldSocket.disconnect).toHaveBeenCalledWith(true)

      // 验证房间中用户被替换
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users.map(user => user.id)).toEqual([
        mockSocket.id,
        peer.id,
      ])
      expect(roomAfter?.hostId).toBe(mockSocket.id)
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map([[clientId, 'resume-key']]),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      // 模拟房主断开连接和保护计时器
      const timer = setTimeout(() => {}, 5000)
      hostTransferTimers.set(roomId, {
        timer,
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
          resumeToken: 'resume-key',
          clientId,
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)

      // 验证房主已恢复
      expect(hostTransferTimers.has(roomId)).toBe(false)
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.hostId).toBe(mockSocket.id)
    })

    it('同一连接创建另一个房间时先离开旧房间', () => {
      const io = createMockServer()
      const browser = createMockSocket()
      registerAuthHandlers(
        io as unknown as Parameters<typeof registerAuthHandlers>[0],
        browser as unknown as Parameters<typeof registerAuthHandlers>[1],
      )
      const create = browser.on.mock.calls.find(
        ([name]) => name === 'create_room',
      )?.[1]
      const first = vi.fn()
      const second = vi.fn()
      const options = { roomName: '房间', username: '房主', clientId: 'client' }
      create(options, first)
      create(options, second)
      const oldRoom = roomStore.getRoom(first.mock.calls[0][0].roomId)
      expect(oldRoom?.users).toEqual([])
      expect(browser.leave).toHaveBeenCalledWith(oldRoom?.id)
      expect(roomStore.findRoomByUserSocketId(browser.id)?.id).toBe(
        second.mock.calls[0][0].roomId,
      )
    })

    it('保护期留一个房主席位，五秒内未归则把房主交给后来加入的成员', () => {
      const io = createMockServer()
      const host = createMockSocket()
      const guest = createMockSocket()
      const another = createMockSocket()
      for (const browser of [host, guest, another]) {
        registerAuthHandlers(
          io as unknown as Parameters<typeof registerAuthHandlers>[0],
          browser as unknown as Parameters<typeof registerAuthHandlers>[1],
        )
      }
      const create = vi.fn()
      host.on.mock.calls.find(([name]) => name === 'create_room')?.[1](
        { roomName: 'room', username: 'Host', clientId: 'host-client' },
        create,
      )
      const roomId = create.mock.calls[0][0].roomId
      host.on.mock.calls.find(([name]) => name === 'disconnect')?.[1]()
      const room = roomStore.getRoom(roomId)
      const enter = (browser: MockSocket) => {
        const ack = vi.fn()
        browser.on.mock.calls.find(([name]) => name === 'join_room')?.[1](
          { roomId, username: browser.id, clientId: browser.id },
          ack,
        )
        return ack.mock.calls[0][0]
      }
      expect(enter(guest).success).toBe(true)
      expect(enter(another).success).toBe(true)
      expect(room?.hostId).toBe(host.id)
      vi.advanceTimersByTime(5000)
      expect(room?.hostId).toBe(guest.id)
      expect(room?.users).toHaveLength(2)
    })

    it('密码房恢复需要本人的房间凭据，缺失凭据不替换已有成员', () => {
      const io = createMockServer()
      const browser = createMockSocket()
      registerAuthHandlers(
        io as unknown as Parameters<typeof registerAuthHandlers>[0],
        browser as unknown as Parameters<typeof registerAuthHandlers>[1],
      )
      const roomId = generateRoomId()
      const host = {
        id: 'active-host',
        username: 'Host',
        clientId: 'browser-id',
        roomId,
      }
      const room = buildMockRoom({
        id: roomId,
        password: '1234',
        users: [host],
        hostId: host.id,
        hostMemberId: '',
        resumeTokens: new Map([[host.clientId, 'private-key']]),
      })
      roomStore.createRoom(room)
      const ack = vi.fn()
      const join = browser.on.mock.calls.find(
        ([name]) => name === 'join_room',
      )?.[1]
      join({ roomId, username: 'Host', clientId: host.clientId }, ack)
      expect(ack).toHaveBeenCalledWith({
        success: false,
        code: 'identity_conflict',
        error: '无法恢复原成员身份',
      })
      expect(room.users).toEqual([host])
      expect(room.hostId).toBe(host.id)
    })

    it('相同昵称的新用户在保护期内无法取得房主身份', () => {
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      // 原房主正处于保护期。
      const timer = setTimeout(() => {}, 5000)
      hostTransferTimers.set(roomId, {
        timer,
        expectedHostClientId: 'host-client',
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
        },
        callback,
      )

      expect(callbackResult?.success).toBe(true)
      expect(hostTransferTimers.has(roomId)).toBe(true)
      expect(room.hostId).toBe(hostSocketId)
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map([['host-client', 'resume-key']]),
        bannedClients: new Set(),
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

  it('校验昵称并只更新当前成员，向整个房间广播结果', () => {
    mockServer = createMockServer()
    mockSocket = createMockSocket()
    registerAuthHandlers(mockServer as any, mockSocket as any)
    const rename = mockSocket.on.mock.calls.find(
      ([event]) => event === 'update_nickname',
    )![1]
    const callback = vi.fn()
    rename('新昵称', callback)
    expect(callback).toHaveBeenLastCalledWith(
      expect.objectContaining({ success: false }),
    )

    const room = roomStore.createRoom(
      buildMockRoom({
        hostId: 'host',
        hostMemberId: '',
        users: [
          {
            id: 'host',
            username: '房主',
            clientId: 'host-client',
            roomId: 'room-123',
          },
          {
            id: mockSocket.id,
            username: '成员',
            clientId: 'member-client',
            roomId: 'room-123',
          },
        ],
      }),
    )
    rename('   ', callback)
    expect(callback).toHaveBeenLastCalledWith(
      expect.objectContaining({ success: false }),
    )
    expect(room.users[1].username).toBe('成员')
    rename('1234567890123', callback)
    expect(room.users[1].username).toBe('123456789012')
    rename(' 新昵称 ', callback)
    expect(callback).toHaveBeenLastCalledWith({ success: true })
    expect(room.users.map(user => user.username)).toEqual(['房主', '新昵称'])
    expect(mockServer.to).toHaveBeenCalledWith(room.id)
    expect(
      mockServer.to.mock.results[mockServer.to.mock.results.length - 1].value
        .emit,
    ).toHaveBeenCalledWith('user_updated', room.users[1])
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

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
        code: 'forbidden',
        error: '无权操作',
      })
    })

    it('无密码房间直接生成普通链接', () => {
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

        // 无密码
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'generate_invite_token',
      )[1]({ roomId }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: true,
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),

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
        code: 'room_missing',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'host-socket' }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'forbidden',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: 'nonexistent' }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'member_missing',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      const callback = vi.fn()

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'kick_user',
      )[1]({ targetUserId: mockSocket.id }, callback)

      expect(callback).toHaveBeenCalledWith({
        success: false,
        code: 'forbidden',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
        'removed',
      )
      expect(targetSocket.disconnect).toHaveBeenCalledWith(true)

      // 验证目标从房间移除
      const roomAfter = roomStore.getRoom(roomId)
      expect(roomAfter?.users).toHaveLength(1)
      expect(roomAfter?.users[0].id).toBe('host-socket')

      // 验证目标添加到 bannedClients
      expect(roomAfter?.bannedClients.has('target-client')).toBe(true)

      // 验证踢人后撤销恢复凭据
      expect(roomAfter?.resumeTokens.has('target-client')).toBe(false)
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
        hostMemberId: '',

        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
      }
      roomStore.createRoom(room)

      // @ts-ignore
      mockSocket.on.mock.calls.find(
        (call: any[]) => call[0] === 'disconnect',
      )[1]()

      // 验证保护计时器已设置
      expect(hostTransferTimers.has(roomId)).toBe(true)
      const protection = hostTransferTimers.get(roomId)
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map([['host-client', 'resume-key']]),
        bannedClients: new Set(),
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
          resumeToken: 'resume-key',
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
        hostMemberId: '',
        messages: [],
        media: emptyMedia(),
        bannedUsers: [],
        resumeTokens: new Map(),
        bannedClients: new Set(),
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

it('排空维护拒绝创建新房间且保留已存在的成员', () => {
  const browser = createMockSocket()
  const io = createMockServer()
  registerAuthHandlers(
    io as unknown as Parameters<typeof registerAuthHandlers>[0],
    browser as unknown as Parameters<typeof registerAuthHandlers>[1],
  )
  const create = browser.on.mock.calls.find(
    ([name]) => name === 'create_room',
  )?.[1]
  const ack = vi.fn()
  roomStore.setDraining(true)
  try {
    create({ roomName: '新房间', username: '用户', clientId: 'id' }, ack)
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, code: 'maintenance' }),
    )
  } finally {
    roomStore.setDraining(false)
  }
  create({ roomName: '新房间', username: '用户', clientId: 'id' }, ack)
  expect(ack).toHaveBeenLastCalledWith(
    expect.objectContaining({ success: true }),
  )
  roomStore.deleteRoom(ack.mock.calls[ack.mock.calls.length - 1][0].roomId)
})
