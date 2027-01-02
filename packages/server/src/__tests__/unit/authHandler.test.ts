import { capture } from '../../state/recovery'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, afterEach } from 'vitest'
import type {
  ClientToServerEvents,
  RoomReply,
  ResumeStatus,
  RoomSession,
  Reply,
} from '@local-party/shared'
import { registerRoomHandlers } from '../../socket/roomHandler'
import { screening } from '../../sessions/screening'
import { resetMedia } from '../../state/media'
import { endRoom } from '../../state/roomLifecycle'
import { roomStore, hostTransferTimers } from '../../state/roomStore'
import { activeTransfers } from '../../state/transferState'
import {
  allocateSeat,
  authorizeJoin,
  roomSnapshot,
} from '../../state/roomAdmission'
import { generateToken, verifyToken } from '../../utils/token'
import {
  itemAt,
  buildMockRoom,
  buildMockUser,
  createMockSocket,
  createMockServer,
  memoryWriter,
} from '../utils/testUtils'

type Create = Parameters<ClientToServerEvents['create_room']>[0]
type Join = Parameters<ClientToServerEvents['join_room']>[0]
type Events = ClientToServerEvents & { disconnect: () => void }
type Confirm = (err: Error | null, current: boolean) => void
const film = { fileName: 'film.mp4', fileSize: 8, fileHash: 'a'.repeat(64) }

function success<T extends object>(reply: Reply<T>) {
  if (!reply.success) throw new Error(reply.error)
  return reply
}

function browser(
  server: ReturnType<typeof createMockServer>,
  id: string,
  writer = memoryWriter(),
) {
  const socket = Object.assign(createMockSocket({ id }), {
    timeout: vi.fn().mockReturnThis(),
  })
  server.sockets.sockets.set(id, socket)
  registerRoomHandlers(
    server as unknown as Parameters<typeof registerRoomHandlers>[0],
    socket as unknown as Parameters<typeof registerRoomHandlers>[1],
    writer,
  )
  function handler<K extends keyof Events>(event: K): Events[K] {
    const call = socket.on.mock.calls.find(([name]) => name === event)
    if (!call) throw new Error('未绑定事件 ' + event)
    return call[1] as Events[K]
  }
  socket.disconnect.mockImplementation(handler('disconnect'))
  socket.emit.mockImplementation(
    (name: string, _id: string, confirm?: Confirm) => {
      if (name === 'confirm_room') confirm?.(null, true)
    },
  )
  function perform(
    action: (reply: (value: RoomReply) => void) => void,
    received = true,
  ) {
    const ack = vi.fn<(value: RoomReply) => void>()
    action(ack)
    expect(ack).toHaveBeenCalledOnce()
    const reply = itemAt(ack.mock.calls, 0)[0]
    if (received && reply.success)
      handler('room_received')(reply.requestId, true)
    return reply
  }
  const user = { username: id, clientId: 'client-' + id }
  return {
    socket,
    handler,
    user,
    create: (data: Partial<Create> = {}, received = true) =>
      perform(
        callback =>
          handler('create_room')(
            { ...user, roomName: '房间', requestId: randomUUID(), ...data },
            callback,
          ),
        received,
      ),
    join: (roomId: string, data: Partial<Join> = {}, received = true) =>
      perform(
        callback =>
          handler('join_room')(
            { ...user, roomId, requestId: randomUUID(), ...data },
            callback,
          ),
        received,
      ),
    invite: (roomId: string) => {
      const ack = vi.fn<(reply: Reply<{ token?: string }>) => void>()
      handler('generate_invite_token')({ roomId }, ack)
      return itemAt(ack.mock.calls, 0)[0]
    },
    kick: (targetUserId: string) =>
      new Promise<Reply>(resolve =>
        handler('kick_user')({ targetUserId }, resolve),
      ),
    handover: (
      targetUserId: string,
      { instanceId, revision }: { instanceId: string; revision: number },
      targetName = targetUserId,
      targetClientId = 'client-' + targetName,
    ) =>
      new Promise<Reply>(resolve =>
        handler('transfer_host')(
          { instanceId, revision, targetUserId, targetName, targetClientId },
          resolve,
        ),
      ),
    disconnect: handler('disconnect'),
    leave: handler('leave_room'),
  }
}

function fixture(password?: string) {
  const io = createMockServer()
  const host = browser(io, 'host')
  const created = success(
    host.create(password !== undefined ? { password } : {}),
  )
  const room = roomStore.getRoom(created.roomId)
  if (!room) throw new Error('房间未创建')
  return { io, host, room, created, guest: browser(io, 'guest') }
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const transfer of activeTransfers.values()) {
    transfer.deadline?.cancel()
  }
  activeTransfers.clear()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
  roomStore.setDraining(false)
})

describe('首页回房资格', () => {
  function probeFixture() {
    const setup = fixture('1234')
    const check = browser(setup.io, 'home').handler('check_room_resume')
    function probe(clientId: string, session: RoomSession) {
      const ack = vi.fn<(result: ResumeStatus) => void>()
      check(
        {
          roomId: setup.room.id,
          clientId,
          instanceId: session.instanceId,
          resumeToken: session.resumeToken,
        },
        ack,
      )
      expect(ack).toHaveBeenCalledOnce()
      return itemAt(ack.mock.calls, 0)[0]
    }
    return { ...setup, probe }
  }

  it('缺少场次或凭据过长只返回暂不可用，不把仍可恢复的放映报为结束', () => {
    const { host, created, probe } = probeFixture()
    host.leave(created.requestId, 'back')
    const check = (changes: Partial<RoomSession>) =>
      probe(host.user.clientId, { ...created, ...changes })
    expect(check({ instanceId: '' })).toEqual({ status: 'unavailable' })
    expect(check({ resumeToken: 'a'.repeat(129) })).toEqual({
      status: 'unavailable',
    })
    expect(check({})).toEqual({ status: 'available', remainingMs: 300000 })
  })

  it('多次核对不续期，房主保护结束后还有四分钟，到第五分钟整失效', () => {
    const { host, created, probe } = probeFixture()
    host.leave(created.requestId, 'back')
    const status = () => probe(host.user.clientId, created)
    expect(status()).toEqual({ status: 'available', remainingMs: 300000 })
    vi.advanceTimersByTime(60000)
    expect(status()).toEqual({ status: 'available', remainingMs: 240000 })
    vi.advanceTimersByTime(239999)
    expect(status()).toEqual({ status: 'available', remainingMs: 1 })
    vi.advanceTimersByTime(1)
    expect(status()).toEqual({ status: 'ended' })
  })

  it('空房到期时清理定时器仍在排队，先前发出的入房确认也不能恢复过期场次', () => {
    const { room, host, created, guest, probe } = probeFixture()
    host.leave(created.requestId, 'back')
    vi.advanceTimersByTime(299_999)
    expect(probe(host.user.clientId, created)).toMatchObject({ remainingMs: 1 })
    const ack = vi.fn()
    let confirm!: Confirm
    guest.socket.emit.mockImplementation((name, _id, reply) => {
      if (name === 'confirm_room') confirm = reply
    })
    guest.handler('join_room')(
      { ...host.user, roomId: room.id, session: created, requestId: 'late' },
      ack,
    )
    vi.setSystemTime(Date.now() + 1)
    expect(probe(host.user.clientId, created)).toEqual({ status: 'ended' })
    confirm(null, true)
    expect(ack).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'room_missing' }),
    )
    expect(room.users).toHaveLength(0)
    expect(room.resumeTokens.get(host.user.clientId)?.token).toBe(
      created.resumeToken,
    )
  })

  it('有朋友留在房内超过五分钟仍能回房，核对不夺回房主', () => {
    const { host, guest, room, created, probe } = probeFixture()
    success(guest.join(room.id, { password: '1234' }))
    host.disconnect()
    vi.advanceTimersByTime(301000)
    expect(probe(host.user.clientId, created)).toEqual({
      status: 'available',
      remainingMs: null,
    })
    expect(room.hostId).toBe(guest.socket.id)
    expect(room.users).toHaveLength(1)
  })

  it('最后一个空位留给断线房主，其他老成员须等保护结束才能回房', () => {
    const { host, guest, room, io, created, probe } = probeFixture()
    const departed = success(guest.join(room.id, { password: '1234' }))
    guest.leave(departed.requestId)
    for (let i = 0; i < 6; i++)
      success(browser(io, 'peer' + i).join(room.id, { password: '1234' }))
    host.disconnect()
    expect(probe(host.user.clientId, created).status).toBe('available')
    expect(probe(guest.user.clientId, departed).status).toBe('unavailable')
    vi.advanceTimersByTime(60000)
    expect(probe(guest.user.clientId, departed).status).toBe('available')
    expect(room.users).toHaveLength(6)
  })

  it('进入维护后隐藏无法恢复的空房，维护结束凭据仍可用', () => {
    const { host, created, probe } = probeFixture()
    host.leave(created.requestId)
    roomStore.setDraining(true)
    expect(probe(host.user.clientId, created)).toEqual({
      status: 'unavailable',
    })
    roomStore.setDraining(false)
    expect(probe(host.user.clientId, created).status).toBe('available')
  })

  it('管理员已开始关房、房间还在内存时就撤下入口', () => {
    const { host, room, created, probe } = probeFixture()
    screening(room).beginClose()
    expect(probe(host.user.clientId, created)).toEqual({
      status: 'unavailable',
    })
  })

  it('房主移除成员后，即使该成员还留着本地凭据也不能回房', async () => {
    const { host, guest, room, probe } = probeFixture()
    const joined = success(guest.join(room.id, { password: '1234' }))
    expect(probe(guest.user.clientId, joined).status).toBe('available')
    expect(await host.kick(guest.socket.id)).toEqual({ success: true })
    expect(probe(guest.user.clientId, joined)).toEqual({
      status: 'unavailable',
    })
  })

  it('移除时目标连接已经消失，不追加禁入记录，原成员仍能恢复', async () => {
    const { io, host, guest, room, probe } = probeFixture()
    const joined = success(guest.join(room.id, { password: '1234' }))
    io.sockets.sockets.delete(guest.socket.id)
    expect(await host.kick(guest.socket.id)).toMatchObject({
      success: false,
      code: 'member_missing',
    })
    expect(room.bannedUsers).toEqual([])
    expect(guest.socket.disconnect).not.toHaveBeenCalled()
    guest.disconnect()
    expect(probe(guest.user.clientId, joined).status).toBe('available')
    const next = browser(io, 'next')
    success(next.join(room.id, { ...guest.user, session: joined }))
    expect(room.users.map(user => user.id)).toEqual(['host', 'next'])
  })

  it('回房确认前被移除，迟到的回执不能恢复新旧凭据或再次占座', async () => {
    const { io, host, guest, room, probe } = probeFixture()
    const first = success(guest.join(room.id, { password: '1234' }))
    guest.disconnect()
    const next = browser(io, 'next')
    const pending = success(
      next.join(room.id, { ...guest.user, session: first }, false),
    )
    success(await host.kick(next.socket.id))
    next.handler('room_received')(pending.requestId, true)
    vi.advanceTimersByTime(10_000)
    const { clientId } = guest.user
    expect(probe(clientId, first).status).toBe('unavailable')
    expect(probe(clientId, pending).status).toBe('unavailable')
    expect(room.resumeTokens.has(clientId)).toBe(false)
    expect(room.interruptedReceipts?.has(clientId)).not.toBe(true)
    expect(room.users.map(user => user.id)).toEqual(['host'])
    expect(
      next.socket.emit.mock.calls.filter(([event]) => event === 'kicked'),
    ).toEqual([['kicked', expect.any(String), 'removed']])
  })

  it('最终回执丢失的凭据可恢复空席，恢复成功后旧凭据不再有效', () => {
    const { guest, room, io, probe } = probeFixture()
    const lost = success(guest.join(room.id, { password: '1234' }, false))
    guest.disconnect()
    expect(probe(guest.user.clientId, lost).status).toBe('available')
    const next = browser(io, 'new')
    const restored = success(
      next.join(room.id, { ...guest.user, session: lost }),
    )
    expect(probe(guest.user.clientId, lost).status).toBe('unavailable')
    expect(probe(guest.user.clientId, restored).status).toBe('available')
    expect(next.socket.disconnect).not.toHaveBeenCalled()
  })
})

describe('认证和席位规则', () => {
  it('首页核对不替换在线成员、不占座、不延长空房期限，拒绝凭据错误和复用房号', () => {
    const { host, room, created, guest } = fixture('1234')
    const data = {
      roomId: room.id,
      clientId: host.user.clientId,
      instanceId: created.instanceId,
      resumeToken: created.resumeToken,
    }
    const check = guest.handler('check_room_resume')
    const reply = vi.fn()
    check(data, reply)
    expect(reply).toHaveBeenLastCalledWith({
      status: 'available',
      remainingMs: null,
    })
    expect(host.socket.disconnect).not.toHaveBeenCalled()
    expect(room.users).toHaveLength(1)
    host.leave(created.requestId, 'back')
    const deadline = room.emptyUntil
    check(data, reply)
    expect(reply).toHaveBeenLastCalledWith({
      status: 'available',
      remainingMs: expect.any(Number),
    })
    expect(room.emptyUntil).toBe(deadline)
    expect(room.users).toHaveLength(0)
    expect(hostTransferTimers.has(room.id)).toBe(true)
    check({ ...data, resumeToken: 'other' }, reply)
    expect(reply).toHaveBeenLastCalledWith({ status: 'unavailable' })
    check({ ...data, instanceId: 'other' }, reply)
    expect(reply).toHaveBeenLastCalledWith({ status: 'ended' })
    room.emptyUntil = Date.now() - 1
    check(data, reply)
    expect(reply).toHaveBeenLastCalledWith({ status: 'ended' })
    roomStore.deleteRoom(room.id)
    check(data, reply)
    expect(reply).toHaveBeenLastCalledWith({ status: 'ended' })
  })

  it('凭据须同时匹配场次和成员，不能仅凭房号继承旧房身份', () => {
    const input = {
      roomId: 'ROOM1',
      requestId: 'request',
      clientId: 'visitor',
      username: '成员',
    }
    const previous: RoomSession = {
      instanceId: 'old',
      resumeToken: 'old-token',
    }
    const room = buildMockRoom({ id: input.roomId, instanceId: 'new' })
    expect(
      authorizeJoin(room, { ...input, session: previous }, 'ip', Date.now())
        ?.code,
    ).toBe('identity_conflict')
    expect(authorizeJoin(room, input, 'ip', Date.now())).toBeUndefined()
    room.resumeTokens.set(input.clientId, {
      token: previous.resumeToken,
      requestId: 'prior',
    })
    expect(
      authorizeJoin(room, { ...input, session: previous }, 'ip', Date.now())
        ?.code,
    ).toBe('identity_conflict')
    expect(
      authorizeJoin(
        room,
        { ...input, session: { ...previous, instanceId: 'new' } },
        'ip',
        Date.now(),
      ),
    ).toBeUndefined()
  })
  it('空房只有原房主带回本人凭据才可恢复，连接仍须对应本人', () => {
    const user = buildMockUser()
    const room = buildMockRoom({ hostMemberId: user.clientId })
    expect(allocateSeat(room, user)).toMatchObject({ restoringHost: false })
    expect(allocateSeat(room, user, true)).toMatchObject({
      restoringHost: true,
    })
    room.users.push(user)
    expect(allocateSeat(room, { ...user, clientId: 'other' })).toMatchObject({
      code: 'identity_conflict',
    })
  })
  it('个人快照不包含私有成员数据、房间密码或其他成员凭据', () => {
    const member = buildMockUser()
    const room = buildMockRoom({
      password: '1234',
      users: [{ ...member, videoDuration: 33 }],
    })
    room.resumeTokens.set(member.clientId, {
      token: 'other-secret',
      requestId: 'other',
    })
    const reply = success(
      roomSnapshot(room, 'entry', 'own-secret', member.clientId),
    )
    expect(reply.users).toEqual([member])
    expect(reply).not.toHaveProperty('password')
    expect(reply).not.toHaveProperty('resumeTokens')
    expect(reply.resumeToken).toBe('own-secret')
  })
})

describe('建房、首次加入与改名限频', () => {
  it('同一地址跨连接共享每分钟五次建房，其他地址独立，到期释放', () => {
    const io = createMockServer()
    for (let i = 0; i < 5; i++) success(browser(io, 'host' + i).create())
    const next = browser(io, 'next')
    expect(next.create()).toMatchObject({
      code: 'rate_limited',
      error: expect.stringContaining('60 秒'),
    })
    expect(next.socket.join).not.toHaveBeenCalled()
    const other = browser(io, 'other')
    other.socket.handshake.address = '192.0.2.1'
    success(other.create())
    vi.advanceTimersByTime(60_000)
    success(next.create())
  })

  it('留空时按连接对端限频，信任网桥后按转发链末尾的访客分别计算建房额度', () => {
    const io = createMockServer()
    vi.stubEnv('LP_TRUSTED_PROXY', '')
    let attempt = 0
    function create(forwarded: string) {
      const visitor = browser(io, 'visitor-' + ++attempt)
      visitor.socket.handshake.address = '::ffff:172.18.0.1'
      visitor.socket.handshake.headers['x-forwarded-for'] = forwarded
      return visitor.create()
    }
    for (let i = 1; i <= 5; i++) success(create('192.0.2.' + i))
    expect(create('192.0.2.6')).toMatchObject({ code: 'rate_limited' })
    vi.stubEnv('LP_TRUSTED_PROXY', '172.18.0.1')
    for (let i = 0; i < 5; i++) success(create('192.0.2.6'))
    expect(create('192.0.2.7, 192.0.2.6')).toMatchObject({
      code: 'rate_limited',
    })
    success(create('192.0.2.7'))
  })

  it('每地址每分钟三十次首次入房，只有有效的恢复身份免计，额度耗尽不影响原座位', () => {
    const { host, guest, io, room, created } = fixture()
    for (let i = 0; i < 29; i++)
      expect(
        guest.join('miss', {
          session: { instanceId: 'old', resumeToken: 'invalid' },
        }),
      ).toMatchObject({ code: 'room_missing' })
    const joined = success(guest.join(room.id))
    const visitor = browser(io, 'visitor')
    expect(visitor.join(room.id)).toMatchObject({ code: 'rate_limited' })
    expect(guest.join('miss')).toMatchObject({ code: 'rate_limited' })
    expect(room.users).toHaveLength(2)
    success(
      browser(io, 'return').join(room.id, { ...host.user, session: created }),
    )
    success(
      browser(io, 'back').join(room.id, { ...guest.user, session: joined }),
    )
    vi.advanceTimersByTime(60_000)
    success(visitor.join(room.id))
  })

  it('同名成员可用代号区分，改名不改历史，确认回房沿用原编号和改名额度', () => {
    const { io, guest, room, host } = fixture()
    const joined = success(
      guest.join(room.id, { username: host.user.username }),
    )
    expect(joined.users.map(u => u.alias)).toEqual(['A', 'B'])
    guest.handler('send_message')({ id: 'hi', content: '你好' }, vi.fn())
    const ack = vi.fn()
    const rename = guest.handler('update_nickname')
    for (let i = 0; i < 5; i++) {
      rename('名字' + i, ack)
      rename('名字' + i, ack)
      expect(ack).toHaveBeenLastCalledWith({ success: true })
    }
    const back = browser(io, 'back')
    const restored = success(
      back.join(room.id, {
        ...guest.user,
        session: joined,
        username: '超出额度',
      }),
    )
    expect(restored.users.find(u => u.id === 'back')).toMatchObject({
      alias: 'B',
      username: '名字4',
    })
    expect(restored.history[0]).toMatchObject({
      alias: 'B',
      username: host.user.username,
    })
    back.handler('update_nickname')('又改名', ack)
    expect(ack).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'rate_limited' }),
    )
    expect(room.users[1]?.username).toBe('名字4')
    host.handler('update_nickname')('同场其他人', ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
    vi.advanceTimersByTime(60_000)
    back.handler('update_nickname')('又改名', ack)
    expect(ack).toHaveBeenLastCalledWith({ success: true })
  })
})

describe('创建与进入', () => {
  it('创建公开房间并在同一回执中返回快照', () => {
    const { room, created, host } = fixture()
    expect(room.id).toMatch(/^[A-Z0-9]{5}$/)
    expect(room.password).toBeUndefined()
    expect(room.hostId).toBe(host.socket.id)
    expect(room.users).toHaveLength(1)
    expect(room.resumeTokens.get(host.user.clientId)?.token).toBe(
      created.resumeToken,
    )
    expect(host.socket.join).toHaveBeenCalledWith(room.id)
    expect(created).toMatchObject({
      roomName: '房间',
      hostId: host.socket.id,
      instanceId: room.instanceId,
      users: room.users,
    })
  })
  it('合法密码仅存在服务器上', () => {
    const { room, created } = fixture('1234')
    expect(room.password).toBe('1234')
    expect(created).not.toHaveProperty('password')
  })
  it('建房者未确认不能清聊或踢人，确认后才能行使权限', async () => {
    const io = createMockServer()
    const host = browser(io, 'host')
    const created = success(host.create({}, false))
    const guest = browser(io, 'guest')
    success(guest.join(created.roomId))
    guest.handler('send_message')({ id: 'hi', content: '你好' }, vi.fn())
    const room = roomStore.getRoom(created.roomId)
    host.handler('clear_chat_history')()
    expect(room?.messages).toMatchObject([{ content: '你好' }])
    expect(await host.kick('guest')).toMatchObject({ code: 'forbidden' })
    host.handler('room_received')(created.requestId, true)
    host.handler('clear_chat_history')()
    expect(room?.messages).toEqual([])
    expect((await host.kick('guest')).success).toBe(true)
  })
  it('临时席位无法改名或创建免密邀请', () => {
    const { guest, room } = fixture('1234')
    const pending = success(guest.join(room.id, { password: '1234' }, false))
    const rename = vi.fn()
    guest.handler('update_nickname')('新名字', rename)
    expect(rename).toHaveBeenCalledWith(
      expect.objectContaining({ success: false }),
    )
    expect(guest.invite(room.id)).toMatchObject({ code: 'forbidden' })
    guest.handler('room_received')(pending.requestId, true)
    expect(room.users[1]?.username).toBe('guest')
    expect(guest.invite(room.id).success).toBe(true)
  })
  it.each(['123', 'ab12'])('拒绝不合规密码 %s', password => {
    expect(
      browser(createMockServer(), 'host').create({ password }),
    ).toMatchObject({ code: 'invalid_password' })
  })
  it('限制昵称与房间名称，并拒绝畸形的请求标识和空昵称', () => {
    const host = browser(createMockServer(), 'host')
    expect(host.create({ username: '  ' })).toMatchObject({
      code: 'invalid_input',
    })
    expect(host.create({ requestId: '' })).toMatchObject({
      code: 'invalid_input',
    })
    const created = success(
      host.create({ username: ' 1234567890123 ', roomName: 'a'.repeat(40) }),
    )
    expect(itemAt(created.users, 0).username).toBe('123456789012')
    expect(created.roomName).toHaveLength(30)
  })
  it('拒绝不存在的房间与缺少连接身份的请求', () => {
    const guest = browser(createMockServer(), 'guest')
    expect(guest.join('WRONG')).toMatchObject({ code: 'room_missing' })
    expect(guest.join('WRONG', { clientId: '' })).toMatchObject({
      code: 'invalid_input',
    })
  })
  it('公开房间允许直接进入，按规范化房号广播一次公开成员', () => {
    const { guest, room, io } = fixture()
    const reply = success(guest.join(room.id.toLowerCase()))
    expect(guest.socket.join).toHaveBeenCalledWith(room.id)
    expect(guest.socket.to).toHaveBeenCalledWith(room.id)
    expect(guest.socket.to(room.id).emit).toHaveBeenCalledWith('user_joined', {
      ...reply.users[1],
      awaitingReceipt: true,
    })
    expect(io.to(room.id).emit).toHaveBeenCalledWith(
      'user_updated',
      reply.users[1],
    )
    expect(reply.users).toEqual(room.users)
    expect(room.resumeTokens.get(guest.user.clientId)?.token).toBe(
      reply.resumeToken,
    )
  })
  it('缺少密码、密码错误和正确密码分别处理', () => {
    const { room, guest } = fixture('1234')
    expect(guest.join(room.id)).toMatchObject({ code: 'password_required' })
    expect(guest.join(room.id, { password: '5678' })).toMatchObject({
      code: 'wrong_password',
    })
    expect(guest.join(room.id, { password: '1234' }).success).toBe(true)
  })
  it('同场同地址一分钟内五次失败冷却一分钟，换连接不重置，重试不续期', () => {
    const { room, io, guest } = fixture('1234')
    const fail = () => guest.join(room.id, { password: '5678' })
    fail()
    vi.advanceTimersByTime(60_000)
    for (let i = 0; i < 6; i++)
      expect(guest.join(room.id)).toMatchObject({ code: 'password_required' })
    for (let i = 0; i < 4; i++)
      expect(fail()).toMatchObject({ code: 'wrong_password' })
    vi.advanceTimersByTime(59_000)
    expect(guest.join(room.id, { token: 'expired' })).toMatchObject({
      code: 'password_cooldown',
      error: expect.stringContaining('60 秒'),
    })
    const next = browser(io, 'next')
    next.socket.handshake.headers['x-forwarded-for'] = '192.0.2.8'
    vi.advanceTimersByTime(59_999)
    expect(next.join(room.id, { password: '1234' })).toMatchObject({
      code: 'password_cooldown',
      error: expect.stringContaining('1 秒'),
    })
    expect(room.users).toHaveLength(1)
    vi.advanceTimersByTime(1)
    success(next.join(room.id, { password: '1234' }))
  })
  it('冷却不影响有效邀请、本人恢复、其他来源或其他场次', () => {
    const { room, io, guest, host, created } = fixture('1234')
    const invite = success(host.invite(room.id))
    for (let i = 0; i < 5; i++) guest.join(room.id, { password: '5678' })
    expect(
      guest.join(room.id, { password: '1234', token: 'bad' }),
    ).toMatchObject({
      code: 'password_cooldown',
    })
    success(browser(io, 'invited').join(room.id, invite))
    const resumed = browser(io, 'resumed')
    success(resumed.join(room.id, { ...host.user, session: created }))
    expect(room.hostId).toBe(resumed.socket.id)
    const other = browser(io, 'other')
    other.socket.handshake.address = '192.0.2.7'
    success(other.join(room.id, { password: '1234' }))
    const second = success(browser(io, 'second').create({ password: '1234' }))
    success(guest.join(second.roomId, { password: '1234' }))
  })
  it('密码通过后清空本地址的失败次数，不会把上位访客的输错次数带给下一位', () => {
    const { room, io, guest } = fixture('1234')
    for (let i = 0; i < 4; i++) guest.join(room.id, { password: '5678' })
    success(guest.join(room.id, { password: '1234' }))
    const next = browser(io, 'next')
    expect(next.join(room.id, { password: '5678' })).toMatchObject({
      code: 'wrong_password',
    })
    success(next.join(room.id, { password: '1234' }))
  })
  it('同一可信代理下分别计算每位访客的入房失败次数', () => {
    vi.stubEnv('LP_TRUSTED_PROXY', '127.0.0.1')
    const { room, io, guest } = fixture('1234')
    guest.socket.handshake.headers['x-forwarded-for'] = '192.0.2.7'
    for (let i = 0; i < 5; i++) guest.join(room.id, { password: '5678' })
    const same = browser(io, 'same')
    same.socket.handshake.headers['x-forwarded-for'] = '192.0.2.8, 192.0.2.7'
    expect(same.join(room.id, { password: '1234' })).toMatchObject({
      code: 'password_cooldown',
    })
    const other = browser(io, 'other')
    other.socket.handshake.headers['x-forwarded-for'] = '192.0.2.8'
    success(other.join(room.id, { password: '1234' }))
  })
  it('同一连接另行创建时退出旧房间', () => {
    const { room, host } = fixture()
    const next = success(host.create())
    expect(host.socket.leave).toHaveBeenCalledWith(room.id)
    expect(room.users).toHaveLength(0)
    expect(roomStore.findRoomByUserSocketId(host.socket.id)?.id).toBe(
      next.roomId,
    )
  })
  it('维护时拒绝创建和空房重入，现有会话可继续加入', () => {
    const { room, guest, host, io } = fixture()
    roomStore.setDraining(true)
    expect(host.create()).toMatchObject({ code: 'maintenance' })
    expect(guest.join(room.id).success).toBe(true)
    host.disconnect()
    guest.disconnect()
    vi.advanceTimersByTime(60_000)
    expect(browser(io, 'another').join(room.id)).toMatchObject({
      code: 'maintenance',
    })
    roomStore.setDraining(false)
    expect(host.create().success).toBe(true)
  })
})

describe('P1-04 超时和 P1-05 退出', () => {
  it('没有通过当前连接的预确认就不能替换成员、占位或取得房主身份', () => {
    const { room, host, created, guest } = fixture()
    const confirms: Confirm[] = []
    guest.socket.emit.mockImplementation(
      (_name: string, _id: string, reply: Confirm) => confirms.push(reply),
    )
    const join = guest.handler('join_room')
    const ack = vi.fn()
    const data = {
      ...host.user,
      roomId: room.id,
      requestId: 'old',
      session: created,
    }
    join(data, ack)
    guest.leave('old')
    itemAt(confirms, 0)(null, true)
    expect(ack).not.toHaveBeenCalled()
    join({ ...data, requestId: 'new' }, ack)
    itemAt(confirms, 1)(new Error('timeout'), false)
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'cancelled' }),
    )
    expect(host.socket.disconnect).not.toHaveBeenCalled()
    expect(room.users.map(user => user.id)).toEqual(['host'])
  })
  it('同号重建与旧请求的迟到确认不能串场', () => {
    const { room, guest } = fixture()
    const confirms: Confirm[] = []
    guest.socket.emit.mockImplementation(
      (_name: string, _id: string, reply: Confirm) => confirms.push(reply),
    )
    const ack = vi.fn()
    guest.handler('join_room')(
      { ...guest.user, roomId: room.id, requestId: 'entry' },
      ack,
    )
    const next = roomStore.createRoom(
      buildMockRoom({ id: room.id, instanceId: 'new' }),
    )
    itemAt(confirms, 0)(null, true)
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'room_missing' }),
    )
    expect(next.users).toHaveLength(0)
  })
  it.each(['确认迟到', '确认丢失'])(
    '管理员结束仍有临时席位的房间，%s也不能再通知超时或影响同号新场',
    async state => {
      const { io, room, guest } = fixture()
      const pending = success(guest.join(room.id, {}, false))
      const server = Object.assign(io, {
        in: () => ({ socketsLeave: vi.fn() }),
      })
      await endRoom(server as unknown as Parameters<typeof endRoom>[0], room, {
        operation: 'a'.repeat(32),
        sessionId: room.instanceId,
        at: Date.now(),
        reason: 'support',
        people: 2,
        tasks: 0,
        result: 'closed',
      })
      expect(io.to(room.id).emit).toHaveBeenCalledWith(
        'room_closed',
        room.instanceId,
        false,
      )
      const next = roomStore.createRoom(
        buildMockRoom({ id: room.id, instanceId: 'new' }),
      )
      io.to(room.id).emit.mockClear()
      guest.socket.emit.mockClear()
      if (state === '确认迟到')
        guest.handler('room_received')(pending.requestId, true)
      vi.advanceTimersByTime(10000)
      expect(guest.socket.emit).not.toHaveBeenCalled()
      expect(io.to(room.id).emit).not.toHaveBeenCalled()
      expect(next.users).toEqual([])
      expect(roomStore.getRoom(room.id)).toBe(next)
    },
  )
  it('下行最终回执丢失时十秒收回第七席，原访客可重试', () => {
    const { room, io, guest } = fixture()
    for (let i = 1; i <= 5; i++)
      success(browser(io, 'member' + i).join(room.id))
    const lost = success(guest.join(room.id, {}, false))
    guest.handler('room_received')('wrong', true)
    vi.advanceTimersByTime(9999)
    expect(browser(io, 'other').join(room.id)).toMatchObject({
      code: 'room_full',
    })
    vi.advanceTimersByTime(1)
    expect(room.users).toHaveLength(6)
    expect(room.resumeTokens.has(guest.user.clientId)).toBe(false)
    const retried = success(guest.join(room.id))
    guest.leave(lost.requestId)
    guest.handler('room_received')(lost.requestId, true)
    vi.advanceTimersByTime(10000)
    expect(room.users).toHaveLength(7)
    expect(room.resumeTokens.get(guest.user.clientId)?.token).toBe(
      retried.resumeToken,
    )
  })
  it('最终回执先于超时回调执行但已满十秒，不授予操作权限，清退只通知一次', () => {
    const { room, guest } = fixture()
    const pending = success(guest.join(room.id, {}, false))
    const deadline = performance.now() + 10_000
    const clock = vi.spyOn(performance, 'now').mockReturnValue(deadline)
    try {
      guest.handler('room_received')(pending.requestId, true)
    } finally {
      clock.mockRestore()
    }
    expect(guest.invite(room.id)).toMatchObject({ code: 'forbidden' })
    expect(room.users.map(user => user.id)).toEqual(['host'])
    vi.advanceTimersByTime(10_000)
    expect(
      guest.socket.emit.mock.calls.filter(([event]) => event === 'kicked'),
    ).toEqual([['kicked', expect.any(String), 'timeout']])
    // 即使浏览器已写入这份凭据，也只能重新走完整入房流程。
    success(guest.join(room.id, { session: pending }))
    expect(guest.invite(room.id)).toMatchObject({ success: true })
  })
  it('客户端取消立即释放，迟到退出与旧场次的回收不影响新房', () => {
    const { room, guest } = fixture()
    const lost = success(guest.join(room.id, {}, false))
    guest.leave(lost.requestId)
    expect(room.users).toHaveLength(1)
    const next = success(guest.create())
    guest.leave(lost.requestId)
    vi.advanceTimersByTime(10_001)
    expect(roomStore.findRoomByUserSocketId('guest')?.id).toBe(next.roomId)
    expect(guest.socket.leave).toHaveBeenCalledTimes(1)
  })
  it('移交跳过未确认席位，即使它排在正常成员前面', () => {
    const { room, io, host, created, guest } = fixture()
    const pending = success(guest.join(room.id, {}, false))
    const healthy = browser(io, 'healthy')
    success(healthy.join(room.id))
    host.leave(created.requestId)
    vi.advanceTimersByTime(0)
    expect(room.hostId).toBe('healthy')
    guest.handler('room_received')(pending.requestId, true)
    expect(room.hostId).toBe('healthy')
  })
  it('全部成员尚未确认时，第一位确认者接任', () => {
    const { room, host, created, guest } = fixture()
    const pending = success(guest.join(room.id, {}, false))
    host.leave(created.requestId)
    vi.advanceTimersByTime(0)
    expect(room.hostId).not.toBe('guest')
    guest.handler('room_received')(pending.requestId, true)
    expect(room.hostId).toBe('guest')
  })
  it('全部未确认席位超时后回收空房', () => {
    const second = fixture()
    success(second.guest.join(second.room.id, {}, false))
    second.host.leave(second.created.requestId)
    vi.advanceTimersByTime(10000)
    expect(second.room.users).toHaveLength(0)
    vi.advanceTimersByTime(300000)
    expect(roomStore.getRoom(second.room.id)).toBeUndefined()
  })
  it('撤销未确认恢复后原凭据仍可使用', () => {
    const { room, host, created, guest } = fixture()
    host.disconnect()
    const restore = success(
      guest.join(room.id, { ...host.user, session: created }, false),
    )
    guest.leave(restore.requestId)
    expect(room.resumeTokens.get(host.user.clientId)?.token).toBe(
      created.resumeToken,
    )
    expect(
      guest.join(room.id, { ...host.user, session: created }).success,
    ).toBe(true)
  })
  it('同一连接确认后才能再次加入，旧请求不能退出新席位', () => {
    const { guest, room } = fixture()
    const first = success(guest.join(room.id, {}, false))
    expect(guest.join(room.id, { session: first })).toMatchObject({
      success: false,
      code: 'busy',
    })
    guest.handler('room_received')(first.requestId, true)
    const renewed = success(guest.join(room.id, { session: first }))
    guest.leave(first.requestId)
    expect(renewed.resumeToken).not.toBe(first.resumeToken)
    expect(room.users.map(user => user.id)).toEqual(['host', 'guest'])
    expect(guest.socket.disconnect).not.toHaveBeenCalled()
    guest.leave(renewed.requestId)
    expect(room.users.map(user => user.id)).toEqual(['host'])
  })
  it('接收端用同一连接重新加入，确认后才能继续响应先前的分享邀请', () => {
    const { room, host, guest } = fixture()
    const session = success(guest.join(room.id))
    resetMedia(room, { kind: 'file', file: film })
    host.handler('send_transfer_offer')(
      {
        name: film.fileName,
        size: film.fileSize,
        sha256: film.fileHash,
        type: 'video/mp4',
      },
      room.media.revision,
      [{ receiverId: guest.socket.id, id: 'offer' }],
      vi.fn(),
    )
    const pending = success(guest.join(room.id, { session }, false))
    guest.handler('accept_transfer')('offer')
    expect(activeTransfers.get('offer')?.phase).toBe('invited')
    guest.handler('room_received')(pending.requestId, true)
    guest.handler('accept_transfer')('offer')
    expect(activeTransfers.get('offer')?.phase).toBe('active')
    guest.handler('end_transfer')('offer', { status: 'completed' })
  })
  it('新凭据未能落盘且回执丢失时，原凭据可恢复这次中断的请求', () => {
    const { room, io, guest } = fixture('1234')
    const first = success(guest.join(room.id, { password: '1234' }))
    guest.disconnect()
    const next = browser(io, 'next')
    const identity = { ...guest.user, session: first }
    const pending = success(next.join(room.id, identity, false))
    next.disconnect()

    const retry = browser(io, 'retry')
    expect(
      retry.join(room.id, { ...identity, previousRequestId: 'unrelated' }),
    ).toMatchObject({ code: 'identity_conflict' })
    const restored = success(
      retry.join(room.id, {
        ...identity,
        previousRequestId: pending.requestId,
      }),
    )
    expect(restored.resumeToken).not.toBe(first.resumeToken)
    expect(restored.users).toContainEqual(
      expect.objectContaining({ id: 'retry', clientId: guest.user.clientId }),
    )
  })
  it.each(['首次加入', '替换原凭据'])(
    'P1-04 %s已落盘但 room_received 前断线，可凭本次快照恢复且不能再次抢占',
    stage => {
      const { room, io, guest } = fixture('1234')
      const first = success(guest.join(room.id, { password: '1234' }, false))
      let saved = first
      if (stage === '替换原凭据') {
        guest.handler('room_received')(first.requestId, true)
        guest.disconnect()
        const next = browser(io, 'next')
        saved = success(
          next.join(room.id, { ...guest.user, session: first }, false),
        )
        next.disconnect()
      } else guest.disconnect()
      expect(room.users).toHaveLength(1)
      const retry = browser(io, 'retry')
      const resume = {
        ...guest.user,
        session: saved,
        previousRequestId: saved.requestId,
      }
      const joined = success(retry.join(room.id, resume))
      expect(joined.resumeToken).not.toBe(saved.resumeToken)
      const late = browser(io, 'late')
      expect(late.join(room.id, resume)).toMatchObject({
        code: 'identity_conflict',
      })
      expect(retry.socket.disconnect).not.toHaveBeenCalled()
      retry.disconnect()
      expect(late.join(room.id, resume)).toMatchObject({
        code: 'identity_conflict',
      })
    },
  )
  it('主动离开一次立即移交，旧房主退出不会踢走新房主', () => {
    const { room, host, guest, created } = fixture()
    success(guest.join(room.id))
    host.leave(created.requestId)
    host.leave(created.requestId)
    vi.advanceTimersByTime(0)
    expect(room.hostId).toBe('guest')
    expect(host.socket.leave).toHaveBeenCalledTimes(1)
  })
})

describe('恢复、替换、移交和清理', () => {
  it.each(['原页重连', '新标签接管'])(
    '旧连接还在时%s，只有带上次请求且已确认的原页能继续协商完的直传',
    kind => {
      const { host, guest, room, created, io } = fixture()
      const joined = success(guest.join(room.id))
      host.handler('publish_file')(
        { requestId: created.requestId, revision: 0, file: film },
        vi.fn(),
      )
      const id = 'ongoing'
      host.handler('send_transfer_offer')(
        {
          name: film.fileName,
          size: film.fileSize,
          sha256: film.fileHash,
          type: 'video/mp4',
        },
        room.media.revision,
        [{ id, receiverId: 'guest' }],
        vi.fn(),
      )
      guest.handler('accept_transfer')(id)
      host.handler('send_transfer_description')(id, {
        round: 0,
        type: 'offer',
        sdp: 'offer',
      })
      guest.handler('send_transfer_description')(id, {
        round: 0,
        type: 'answer',
        sdp: 'answer',
      })
      const toHost = vi.fn()
      io.to.mockImplementation((to: string) => ({
        emit: to === 'host' ? toHost : vi.fn(),
      }))
      const next = browser(io, 'next')
      const samePage = kind === '原页重连'
      const pending = success(
        next.join(
          room.id,
          {
            ...guest.user,
            session: joined,
            ...(samePage && { previousRequestId: joined.requestId }),
          },
          false,
        ),
      )
      if (samePage)
        expect(toHost).toHaveBeenCalledExactlyOnceWith(
          'transfer_interrupted',
          id,
        )
      const complete = () =>
        next.handler('end_transfer')(id, { status: 'completed' })
      complete()
      expect(activeTransfers.has(id)).toBe(samePage)
      next.handler('room_received')(pending.requestId, true)
      if (samePage)
        expect(toHost).toHaveBeenLastCalledWith('transfer_rejoined', id, 'next')
      complete()
      const share = room.messages.find(
        m => m.type === 'share' && m.transferId === id,
      )
      expect(share).toMatchObject({
        state: { status: samePage ? 'completed' : 'failed' },
      })
      expect(activeTransfers.size).toBe(0)
    },
  )

  it('接收者被新标签接管时结束旧直传，按接受顺序补位且不影响并行传输', () => {
    const { host, guest, created, room, io } = fixture()
    const joined = success(guest.join(room.id))
    const b = browser(io, 'b'),
      c = browser(io, 'c'),
      d = browser(io, 'd')
    for (const peer of [b, c, d]) success(peer.join(room.id))
    host.handler('publish_file')(
      { requestId: created.requestId, revision: 0, file: film },
      vi.fn(),
    )
    for (const batch of [
      ['guest', 'b'],
      ['c', 'd'],
    ]) {
      const reply = vi.fn()
      host.handler('send_transfer_offer')(
        {
          name: film.fileName,
          size: film.fileSize,
          sha256: film.fileHash,
          type: 'video/mp4',
        },
        room.media.revision,
        batch.map(receiverId => ({ receiverId, id: 't-' + receiverId })),
        reply,
      )
      expect(reply).toHaveBeenCalledExactlyOnceWith({ success: true })
    }
    for (const peer of [guest, b, d, c])
      peer.handler('accept_transfer')('t-' + peer.socket.id)
    expect(activeTransfers.get('t-guest')?.phase).toBe('active')
    expect(activeTransfers.get('t-d')?.phase).toBe('queued')

    const toHost = vi.fn()
    io.to.mockImplementation((id: string) => ({
      emit: id === 'host' ? toHost : vi.fn(),
    }))
    const next = browser(io, 'next')
    const restored = success(
      next.join(room.id, { ...guest.user, session: joined }),
    )
    expect(guest.socket.disconnect).toHaveBeenCalledWith(true)
    expect(activeTransfers.has('t-guest')).toBe(false)
    const oldShare = restored.history.find(
      message => message.type === 'share' && message.transferId === 't-guest',
    )
    expect(oldShare).toMatchObject({ state: { status: 'failed' } })
    expect(toHost.mock.calls).toEqual([
      [
        'transfer_ended',
        't-guest',
        expect.objectContaining({ status: 'failed' }),
      ],
      ['transfer_accepted', 't-d'],
    ])
    guest.handler('end_transfer')('t-guest', { status: 'completed' })
    expect(activeTransfers.get('t-b')?.phase).toBe('active')
    expect(activeTransfers.get('t-d')?.phase).toBe('active')
    expect(activeTransfers.get('t-c')?.phase).toBe('queued')
    b.handler('end_transfer')('t-b', { status: 'completed' })
    expect(toHost).toHaveBeenLastCalledWith('transfer_accepted', 't-c')
    for (const peer of [c, d])
      peer.handler('end_transfer')('t-' + peer.socket.id, {
        status: 'completed',
      })
    expect(activeTransfers.size).toBe(0)
  })
  it('在线影片重连后仍匹配当前版本，但需新设备重新报告就绪', () => {
    const { guest, room, io } = fixture()
    resetMedia(room, {
      kind: 'online',
      player: 'youtube',
      provider: { id: 'youtube', name: 'YouTube' },
      videoId: 'M7lc1UVf-VE',
      title: '点播',
      part: { id: 'main', label: '点播', durationSeconds: 120 },
    })
    const joined = success(guest.join(room.id))
    const { revision } = room.media
    guest.handler('online_ready')({ revision, duration: 120 })
    expect(room.users.find(user => user.id === 'guest')?.playbackStatus).toBe(
      'ready',
    )
    const next = browser(io, 'next')
    const restored = success(
      next.join(room.id, { ...guest.user, session: joined }),
    )
    expect(restored.users.find(user => user.id === 'next')).toMatchObject({
      matchedRevision: revision,
      playbackStatus: 'loading',
    })
    next.handler('online_ready')({ revision, duration: 120 })
    expect(room.users.find(user => user.id === 'next')?.playbackStatus).toBe(
      'ready',
    )
  })
  it('保护期结束后其他成员接管空房，首次快照不继承旧影片和进度', () => {
    const { host, guest, room, created } = fixture()
    host.handler('publish_file')(
      { requestId: created.requestId, revision: 0, file: film },
      vi.fn(),
    )
    const { revision } = room.media
    host.disconnect()
    vi.advanceTimersByTime(60_000)
    expect(room.media.source).toEqual({ kind: 'file', file: film })
    const joined = success(guest.join(room.id))
    expect(joined.hostId).toBe('')
    expect(joined.media).toEqual({
      revision,
      source: null,
      playback: null,
      subtitle: null,
    })
    expect(room.hostId).toBe('guest')
    expect(room.media).toEqual({ ...joined.media, revision: revision + 1 })
  })
  it('替换只影响本人，轮换凭据后旧标签不能抢回或删除新连接', () => {
    const { room, host, guest, io, created } = fixture()
    success(guest.join(room.id))
    const next = browser(io, 'next')
    const replacement = success(
      next.join(room.id, { ...host.user, session: created }),
    )
    expect(host.socket.emit).toHaveBeenCalledWith(
      'kicked',
      '您已在其他标签页或设备登录',
      'replaced',
    )
    expect(host.socket.disconnect).toHaveBeenCalledWith(true)
    expect(room.users.map(user => user.id)).toEqual(['next', 'guest'])
    expect(room.hostId).toBe('next')
    expect(replacement.resumeToken).not.toBe(created.resumeToken)
    host.leave(created.requestId)
    expect(
      browser(io, 'late').join(room.id, { ...host.user, session: created }),
    ).toMatchObject({ code: 'identity_conflict' })
    expect(room.resumeTokens.get(host.user.clientId)?.token).toBe(
      replacement.resumeToken,
    )
    expect(next.socket.disconnect).not.toHaveBeenCalled()
  })
  it('P2-05 受限设备无法写入新凭据时旧凭据保留，旧连接自动恢复不能挤掉新连接', () => {
    const { room, host, created, io } = fixture('1234')
    host.disconnect()
    const fresh = browser(io, 'fresh')
    const next = success(
      fresh.join(room.id, { ...host.user, session: created }, false),
    )
    fresh.handler('room_received')(next.requestId, false)
    expect(room.resumeTokens.get(host.user.clientId)).toEqual({
      requestId: next.requestId,
      token: created.resumeToken,
    })
    const late = browser(io, 'late')
    expect(
      late.join(room.id, {
        ...host.user,
        session: created,
        previousRequestId: created.requestId,
      }),
    ).toMatchObject({ code: 'identity_conflict' })
    expect(fresh.socket.disconnect).not.toHaveBeenCalled()
    fresh.disconnect()
    expect(
      late.join(room.id, {
        ...host.user,
        session: created,
        previousRequestId: next.requestId,
      }).success,
    ).toBe(true)
  })
  it('密码房缺少凭据不能替换已有成员', () => {
    const { room, guest, host } = fixture('1234')
    expect(
      guest.join(room.id, { ...host.user, password: '1234' }),
    ).toMatchObject({ code: 'identity_conflict' })
    expect(room.hostId).toBe(host.socket.id)
  })
  it('六十秒保护期内只有本人可以恢复，未归则按顺序移交', () => {
    const { room, io, host, guest } = fixture()
    host.disconnect()
    expect(hostTransferTimers.has(room.id)).toBe(true)
    success(guest.join(room.id, { username: host.user.username }))
    for (let i = 0; i < 5; i++) success(browser(io, 'peer' + i).join(room.id))
    expect(browser(io, 'full').join(room.id)).toMatchObject({
      code: 'room_full',
    })
    vi.advanceTimersByTime(59_999)
    expect(room.users.some(user => user.id === room.hostId)).toBe(false)
    vi.advanceTimersByTime(1)
    expect(room.hostId).toBe('guest')
    expect(hostTransferTimers.has(room.id)).toBe(false)
  })
  it('换片后房主掉线，旧片就绪不能抢先接任，新片可播成员接管后原房主重连不能控制播放', () => {
    const { room, host, guest, created, io } = fixture()
    const next = browser(io, 'next')
    success(guest.join(room.id))
    success(next.join(room.id))
    const second = { ...film, fileHash: 'b'.repeat(64) }
    const publish = (revision: number, file: typeof film) =>
      host.handler('publish_file')(
        { requestId: created.requestId, revision, file },
        vi.fn(),
      )
    const ready = {
      revision: 1,
      matched: true,
      status: 'ready',
      duration: 100,
    } as const
    publish(0, film)
    guest.handler('report_file_match')(ready)
    publish(1, second)
    host.handler('playback_command')({
      revision: 2,
      kind: 'play',
      timestamp: 20,
      rate: 1.5,
      state: 'playing',
    })
    vi.advanceTimersByTime(2000)
    host.disconnect()
    guest.handler('report_file_match')(ready)
    next.handler('report_file_match')({ ...ready, revision: 2 })
    vi.advanceTimersByTime(60_000)
    expect(room.hostId).toBe('next')
    expect(room.media).toMatchObject({
      revision: 3,
      source: { kind: 'file', file: second },
      playback: { state: 'paused', timestamp: 23, rate: 1.5 },
    })
    const original = browser(io, 'returned')
    const restored = success(
      original.join(room.id, { ...host.user, session: created }),
    )
    expect(restored.hostId).toBe('next')
    original.handler('playback_command')({
      revision: 3,
      kind: 'play',
      state: 'playing',
      timestamp: 0,
      rate: 1,
    })
    expect(room.media.playback).toMatchObject({
      state: 'paused',
      timestamp: 23,
    })
  })

  it('保护期内携带凭据恢复后原计时器不再移交', () => {
    const { room, io, host, guest, created } = fixture()
    success(guest.join(room.id))
    host.disconnect()
    vi.advanceTimersByTime(59_999)
    const restored = success(
      browser(io, 'new').join(room.id, { ...host.user, session: created }),
    )
    expect(hostTransferTimers.has(room.id)).toBe(false)
    vi.advanceTimersByTime(60_001)
    expect(room.hostId).toBe('new')
    expect(restored.hostId).toBe('new')
  })
  it('断开未入房连接没有副作用，房主短断后空房保留五分钟', () => {
    const { room, host, guest } = fixture()
    guest.disconnect()
    expect(room.users).toHaveLength(1)
    host.disconnect()
    expect(room.users).toHaveLength(0)
    vi.advanceTimersByTime(300_000 - 1)
    expect(roomStore.getRoom(room.id)).toBe(room)
    vi.advanceTimersByTime(1)
    expect(roomStore.getRoom(room.id)).toBeUndefined()
  })
  it('移除离开的成员并通知其他人，房主移交后清理空房', () => {
    const { room, io, host, guest } = fixture()
    success(guest.join(room.id))
    guest.disconnect()
    expect(room.users.map(user => user.id)).toEqual(['host'])
    expect(io.to(room.id).emit).toHaveBeenCalledWith('user_left', 'guest')
    host.disconnect()
    vi.advanceTimersByTime(360_000)
    expect(roomStore.getRoom(room.id)).toBeUndefined()
  })
})

describe('空房接管以最终确认为准', () => {
  function interrupted(at: number) {
    const state = fixture()
    const { room, host } = state
    resetMedia(room, { kind: 'file', file: film })
    host.handler('playback_command')({
      revision: 1,
      kind: 'seek',
      state: 'paused',
      timestamp: 8,
      rate: 1.5,
    })
    room.subtitleBytes = Buffer.from('track')
    room.media.subtitle = { name: 'a.vtt', size: 5, version: 'v', gzip: false }
    host.disconnect()
    vi.advanceTimersByTime(at)
    return state
  }
  for (const at of [59_999, 60_000, 60_001]) {
    it.each(['断线', '超时'])(
      at + ' 毫秒占座后%s，原房主仍可恢复影片、进度及字幕',
      outcome => {
        const { room, host, guest, created, io } = interrupted(at)
        const pending = success(guest.join(room.id, {}, false))
        vi.advanceTimersByTime(100)
        if (outcome === '断线') guest.disconnect()
        vi.advanceTimersByTime(10_000)
        guest.handler('room_received')(pending.requestId, true)
        expect(room.users).toHaveLength(0)
        const back = success(
          browser(io, 'back').join(room.id, {
            ...host.user,
            session: created,
          }),
        )
        expect(room.hostId).toBe('back')
        expect(back.media).toMatchObject({
          revision: 1,
          source: { file: film },
          playback: { timestamp: 8, rate: 1.5 },
          subtitle: { version: 'v' },
        })
        expect(room.subtitleBytes?.toString()).toBe('track')
      },
    )
  }
  it('等待中原房主先确认，同版本的原片广播给曾收到空白视图的访客', () => {
    const { room, host, created, io, guest } = interrupted(60_000)
    const pending = success(guest.join(room.id, {}, false))
    expect(pending.media.source).toBeNull()
    expect(room.hostId).toBe('')
    expect(room.hostMemberId).toBe(host.user.clientId)
    const back = success(
      browser(io, 'back').join(room.id, {
        ...host.user,
        session: created,
      }),
    )
    guest.handler('room_received')(pending.requestId, true)
    expect(room.hostId).toBe('back')
    expect(back.media.source).toMatchObject({ file: film })
    expect(back.media.revision).toBe(pending.media.revision)
    expect(io.to(room.id).emit).toHaveBeenCalledWith(
      'media_updated',
      back.media,
    )
  })
  it('多人待确认，先确认的访客接管一次，原房主的迟到确认不抢回房间', () => {
    const { room, host, created, io, guest } = interrupted(59_999)
    const earlier = success(guest.join(room.id, {}, false))
    expect(earlier.media.source).toMatchObject({ file: film })
    vi.advanceTimersByTime(1)
    const back = browser(io, 'back')
    const pending = success(
      back.join(
        room.id,
        {
          ...host.user,
          session: created,
        },
        false,
      ),
    )
    const next = browser(io, 'next')
    const latest = success(next.join(room.id, {}, false))
    expect(latest.media.source).toBeNull()
    next.handler('room_received')(latest.requestId, true)
    expect(room.hostId).toBe('next')
    expect(room.media.source).toBeNull()
    expect(room.media.revision).toBe(2)
    expect(room.subtitleBytes).toBeUndefined()
    expect(io.to(room.id).emit).toHaveBeenCalledWith(
      'media_updated',
      room.media,
    )
    resetMedia(room, { kind: 'file', file: film })
    back.handler('room_received')(pending.requestId, true)
    guest.handler('room_received')(earlier.requestId, true)
    expect(room.hostId).toBe('next')
    expect(room.media.revision).toBe(3)
    expect(room.media.source).toMatchObject({ file: film })
  })
})

describe('回房保护和手动移交', () => {
  it.each([2, 7])(
    '%i 人房第 59 秒回房，无人可越权，新连接不受旧退出影响',
    async size => {
      const { room, host, created, io, guest } = fixture()
      success(guest.join(room.id))
      for (let i = 2; i < size; i++) success(browser(io, 'p' + i).join(room.id))
      host.disconnect()
      vi.advanceTimersByTime(59_000)
      expect(
        await guest.handover('guest', {
          instanceId: room.instanceId,
          revision: 0,
        }),
      ).toMatchObject({ code: 'forbidden' })
      expect(browser(io, 'spoof').join(room.id, host.user)).toMatchObject({
        code: 'identity_conflict',
      })
      const restored = success(
        browser(io, 'restored').join(room.id, {
          ...host.user,
          session: created,
        }),
      )
      expect(restored.hostId).toBe('restored')
      host.disconnect()
      vi.advanceTimersByTime(60_000)
      expect(room.hostId).toBe('restored')
      expect(room.users).toHaveLength(size)
    },
  )
  it.each(['定时器先执行', '回执先到达'])(
    '第 60 秒回执迟到，先前未确认的恢复不延长保护期（%s）',
    order => {
      const { room, host, created, io, guest } = fixture()
      success(guest.join(room.id))
      host.disconnect()
      vi.advanceTimersByTime(59_999)
      const late = browser(io, 'late')
      const pending = success(
        late.join(room.id, { ...host.user, session: created }, false),
      )
      const confirm = () =>
        late.handler('room_received')(pending.requestId, true)
      if (order === '定时器先执行') {
        vi.advanceTimersByTime(1)
        confirm()
      } else {
        // 事件循环繁忙时，保护期已到，定时器仍在排队。
        const deadline = performance.now() + 1
        const clock = vi.spyOn(performance, 'now').mockReturnValue(deadline)
        try {
          confirm()
        } finally {
          clock.mockRestore()
        }
        expect(room.hostId).toBe('guest')
        const revision = room.media.revision
        vi.advanceTimersByTime(1)
        expect(room.media.revision).toBe(revision)
      }
      expect(room.hostId).toBe('guest')
      expect(room.users).toHaveLength(2)
    },
  )
  it('旧连接尚未断开时刷新，凭据替换也需最终确认才能行使权限', () => {
    const { room, host, created, guest, io } = fixture()
    success(guest.join(room.id))
    const refresh = browser(io, 'refresh')
    const pending = success(
      refresh.join(room.id, { ...host.user, session: created }, false),
    )
    const ack = vi.fn()
    refresh.handler('publish_file')(
      { requestId: pending.requestId, revision: 0, file: film },
      ack,
    )
    expect(ack).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ success: false, code: 'forbidden' }),
    )
    expect(room.media.source).toBeNull()
    refresh.disconnect()
    vi.advanceTimersByTime(59_999)
    expect(hostTransferTimers.has(room.id)).toBe(true)
    const returned = browser(io, 'returned')
    success(returned.join(room.id, { ...host.user, session: pending }))
    expect(room.hostId).toBe('returned')
    vi.advanceTimersByTime(1)
    expect(room.hostId).toBe('returned')
  })
  it('房主刷新替换旧连接时，冻结进度不能越过旧播放器已报告的片尾', () => {
    const { room, host, created, io } = fixture()
    host.handler('publish_file')(
      { requestId: created.requestId, revision: 0, file: film },
      vi.fn(),
    )
    host.handler('report_file_match')({
      matched: true,
      revision: 1,
      status: 'ready',
      duration: 90,
    })
    host.handler('playback_command')({
      revision: 1,
      kind: 'play',
      state: 'playing',
      timestamp: 89,
      rate: 2,
    })
    vi.advanceTimersByTime(1500)
    const tab = browser(io, 'refresh')
    const snapshot = success(
      tab.join(room.id, { ...host.user, session: created }),
    )
    expect(snapshot.media.playback).toMatchObject({
      timestamp: 90,
      state: 'waiting',
      rate: 2,
      revision: 1,
    })
    expect(room.hostId).toBe('refresh')
    expect(room.media.playback).toEqual(snapshot.media.playback)
  })

  it('房主在片尾换标签页，保留当前集和进度，撤销下一集提示及连播权限', () => {
    const { room, host, created, io } = fixture()
    const videoId = 'BV1xx411c7mD'
    const first = { id: '1', label: '第一集', durationSeconds: 120 }
    const second = { id: '2', label: '第二集', durationSeconds: 120 }
    const url = 'https://test.bilivideo.com/first.mp4'
    resetMedia(room, {
      kind: 'online',
      player: 'native',
      provider: { id: 'bilibili', name: '哔哩哔哩' },
      videoId,
      title: '分 P 连播',
      part: first,
      stream: { version: 1, url },
      series: { startRevision: 1, index: 0, total: 2, nextTitle: second.label },
    })
    room.stream = {
      resolve: async () => url,
      attempts: [],
      playlist: [
        { videoId, cid: 101, part: first, title: first.label },
        { videoId, cid: 102, part: second, title: second.label },
      ],
    }
    const ended = {
      revision: room.media.revision,
      timestamp: first.durationSeconds,
      kind: 'ended',
      state: 'ended',
      rate: 1,
    } as const
    host.handler('playback_command')(ended)
    const tab = browser(io, 'new-tab')
    const { media } = success(
      tab.join(room.id, { ...host.user, session: created }),
    )
    expect(media).toMatchObject({
      revision: ended.revision,
      source: { videoId, part: first, series: { index: 0 } },
      playback: { timestamp: ended.timestamp, state: 'waiting' },
    })
    expect(media.source).not.toHaveProperty('series.nextTitle')
    expect(room.stream?.playlist).toBeUndefined()

    // 新房主页再次到达片尾，即使用最新序号也不能继续旧连播。
    tab.handler('playback_command')(ended)
    const playback = room.media.playback
    if (playback?.state !== 'ended') throw new Error('未进入片尾')
    const ack = vi.fn()
    tab.handler('series_control')(
      {
        action: 'advance',
        revision: media.revision,
        sequence: playback.sequence,
      },
      ack,
    )
    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'invalid_media' }),
    )
  })
  it('临界时刻仅原房主正在回房，回执过期后没有其他确认成员仍按空房恢复', () => {
    const { room, host, created, io } = fixture()
    host.handler('publish_file')(
      { requestId: created.requestId, revision: 0, file: film },
      vi.fn(),
    )
    host.disconnect()
    vi.advanceTimersByTime(59_999)
    const back = browser(io, 'back')
    const pending = success(
      back.join(room.id, { ...host.user, session: created }, false),
    )
    vi.advanceTimersByTime(1)
    back.handler('room_received')(pending.requestId, true)
    expect(room.hostId).toBe('back')
    expect(room.media.source).toMatchObject({ file: film })
    expect(room.media.revision).toBe(1)
  })
  it('站内后退保护原房主，回房后旧请求不能移交，切到另一间立即移交', () => {
    const { room, host, created, guest } = fixture()
    success(guest.join(room.id))
    host.leave(created.requestId, 'back')
    vi.advanceTimersByTime(59_000)
    expect(hostTransferTimers.has(room.id)).toBe(true)
    const restored = success(host.join(room.id, { session: created }))
    expect(restored.hostId).toBe('host')
    host.leave(created.requestId)
    expect(room.hostId).toBe('host')
    host.leave(restored.requestId, 'back')
    success(host.create())
    expect(room.hostId).toBe('guest')
    expect(hostTransferTimers.has(room.id)).toBe(false)
  })
  it('站内后退的旧连接不能取消另一连接重新获得的保护', () => {
    const { room, host, guest, created, io } = fixture()
    success(guest.join(room.id))
    host.leave(created.requestId, 'back')
    const returned = browser(io, 'new')
    success(returned.join(room.id, { ...host.user, session: created }))
    returned.disconnect()
    success(host.create())
    expect(hostTransferTimers.has(room.id)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(room.hostId).toBe('guest')
  })
  it('同一连接换身份后同名重入，旧移交确认失效', async () => {
    const { room, host, guest } = fixture()
    const first = success(guest.join(room.id))
    guest.leave(first.requestId)
    success(guest.join(room.id, { clientId: 'new' }))
    const request = { instanceId: room.instanceId, revision: 0 }
    expect((await host.handover('guest', request)).success).toBe(false)
    success(await host.handover('guest', request, 'guest', 'new'))
  })
  it('无片时只能移交给已确认的其他成员，归还后旧请求失效', async () => {
    const { room, host, guest } = fixture()
    const request = { instanceId: room.instanceId, revision: 0 }
    const joining = success(guest.join(room.id, {}, false))
    expect((await host.handover('guest', request)).success).toBe(false)
    guest.handler('room_received')(joining.requestId, true)
    expect((await host.handover('host', request)).success).toBe(false)
    expect(
      (await host.handover('guest', { ...request, instanceId: 'old' })).success,
    ).toBe(false)
    success(await host.handover('guest', request))
    expect(room.hostId).toBe('guest')
    expect((await host.handover('guest', request)).success).toBe(false)
    success(await guest.handover('host', { ...request, revision: 1 }))
    expect((await host.handover('guest', request)).success).toBe(false)
    expect(room.hostId).toBe('host')
    expect(room.media.revision).toBe(2)
    expect(room.messages).toMatchObject([
      { kind: 'host', username: guest.user.username, alias: 'B' },
      { kind: 'host', username: host.user.username, alias: 'A' },
    ])
  })
  it('核对可播和连接，移交按共同进度暂停，保留字幕与倍速，仅结束旧分享', async () => {
    const { room, host, guest, created, io } = fixture()
    const joined = success(guest.join(room.id))
    success(browser(io, 'other').join(room.id))
    host.handler('publish_file')(
      { requestId: created.requestId, revision: 0, file: film },
      vi.fn(),
    )
    const request = { instanceId: room.instanceId, revision: 1 }
    const ready = {
      matched: true,
      revision: 1,
      status: 'ready',
      duration: 100,
    } as const
    host.handler('report_file_match')(ready)
    expect((await host.handover('guest', request)).success).toBe(false)
    guest.handler('report_file_match')({
      matched: true,
      revision: 1,
      status: 'failed',
    })
    expect((await host.handover('guest', request)).success).toBe(false)
    guest.handler('report_file_match')(ready)
    const other = browser(io, 'changed')
    success(other.join(room.id, { ...guest.user, session: joined }))
    other.handler('report_file_match')(ready)
    expect((await host.handover('guest', request)).success).toBe(false)
    host.handler('send_transfer_offer')(
      {
        name: film.fileName,
        size: film.fileSize,
        sha256: film.fileHash,
        type: 'video/mp4',
      },
      1,
      [{ receiverId: 'other', id: 'old' }],
      vi.fn(),
    )
    expect(activeTransfers.has('old')).toBe(true)
    room.media.subtitle = {
      name: 'track.vtt',
      size: 7,
      version: 'abc',
      gzip: false,
    }
    host.handler('playback_command')({
      revision: 1,
      kind: 'play',
      state: 'playing',
      timestamp: 10,
      rate: 1.5,
    })
    room.playbackAt = performance.now() - 2000
    expect(
      (await host.handover('changed', request, '旧昵称', 'client-guest'))
        .success,
    ).toBe(false)
    for (const status of [
      'offline',
      'blocked',
      'unsupportedRate',
      'unmatched',
      'waiting',
    ] as const) {
      other.handler('update_follow_state')({ revision: 1, status })
      expect((await host.handover('changed', request, 'guest')).success).toBe(
        false,
      )
    }
    other.handler('update_follow_state')({ revision: 1, status: 'paused' })
    success(await host.handover('changed', request, 'guest'))
    expect(room.hostId).toBe('changed')
    expect(room.media.revision).toBe(2)
    expect(room.media.subtitle?.version).toBe('abc')
    expect(room.media.playback).toMatchObject({
      rate: 1.5,
      state: 'paused',
      kind: 'restore',
      timestamp: 13,
    })
    expect(activeTransfers.size).toBe(0)
    host.handler('playback_command')({
      revision: 2,
      kind: 'play',
      state: 'playing',
      timestamp: 4,
      rate: 1,
    })
    expect(room.media.playback?.timestamp).toBe(13)
  })
})

describe('昵称、邀请与移除', () => {
  it('校验昵称并只更新当前成员，向全房广播公开字段', () => {
    const { room, guest, io } = fixture()
    const rename = guest.handler('update_nickname')
    const ack = vi.fn()
    rename('来宾', ack)
    expect(ack).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'not_connected' }),
    )
    success(guest.join(room.id))
    rename(' ', ack)
    expect(ack).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'invalid_input' }),
    )
    expect(itemAt(room.users, 1).username).toBe('guest')
    rename('1234567890123', ack)
    expect(itemAt(room.users, 1).username).toBe('123456789012')
    itemAt(room.users, 1).videoDuration = 30
    rename(' 新昵称 ', ack)
    expect(room.users.map(user => user.username)).toEqual(['host', '新昵称'])
    expect(io.to(room.id).emit).toHaveBeenLastCalledWith('user_updated', {
      ...guest.user,
      alias: 'B',
      id: 'guest',
      username: '新昵称',
      roomId: room.id,
    })
  })
  it('非成员不能邀请，公开房无需凭据', () => {
    const { room, guest, host } = fixture()
    expect(guest.invite(room.id)).toMatchObject({ code: 'forbidden' })
    expect(host.invite(room.id)).toEqual({ success: true })
  })
  it('密码房按场次签发，三分钟到期，旧邀请不能用于同号新房', () => {
    const { room, guest, host, io } = fixture('1234')
    const { token } = success(host.invite(room.id))
    if (!token) throw new Error('缺少令牌')
    expect(guest.join(room.id, { token }).success).toBe(true)
    expect(verifyToken(token, room.id)).toBe(false)
    expect(verifyToken(token, 'another-instance')).toBe(false)
    vi.advanceTimersByTime(179999)
    expect(verifyToken(token, room.instanceId)).toBe(true)
    vi.advanceTimersByTime(1)
    const visitor = browser(io, 'other')
    expect(visitor.join(room.id, { token })).toMatchObject({
      code: 'invalid_invite',
    })
    expect(visitor.join(room.id, { password: '1234' }).success).toBe(true)
    expect(verifyToken(generateToken('other', 3), room.instanceId)).toBe(false)
  })
  it.each(['kick_user', 'transfer_host'] as const)(
    '%s 等快照提交后才确认，失败时明确告知',
    async event => {
      const { room, guest, host } = fixture()
      success(guest.join(room.id))
      const pending = Promise.withResolvers<boolean>()
      room.writer.checkpoint = () => pending.promise
      const { promise, resolve } = Promise.withResolvers<Reply>()
      const ack = vi.fn(resolve)
      if (event === 'kick_user')
        host.handler(event)({ targetUserId: guest.socket.id }, ack)
      else
        host.handler(event)(
          {
            instanceId: room.instanceId,
            revision: room.media.revision,
            targetUserId: guest.socket.id,
            targetName: guest.user.username,
            targetClientId: guest.user.clientId,
          },
          ack,
        )
      expect(ack).not.toHaveBeenCalled()
      pending.resolve(false)
      await expect(promise).resolves.toMatchObject({
        code: 'storage_unavailable',
      })
      expect(ack).toHaveBeenCalledOnce()
    },
  )
  it('仅允许房主移除其他已有成员', async () => {
    const { room, guest, host } = fixture()
    expect(await guest.kick(host.socket.id)).toMatchObject({
      code: 'room_missing',
    })
    success(guest.join(room.id))
    expect(await guest.kick(host.socket.id)).toMatchObject({
      code: 'forbidden',
    })
    expect(await host.kick('unknown')).toMatchObject({ code: 'member_missing' })
    expect(await host.kick(host.socket.id)).toMatchObject({ code: 'forbidden' })
  })
  it('房主权限只在当前场次有效，换房后仍按新座位判断角色', async () => {
    const { io, host, guest, room } = fixture()
    success(guest.join(room.id))
    const second = browser(io, 'second')
    const other = success(second.create({ password: '1234' }))
    const target = {
      instanceId: other.instanceId,
      revision: other.media.revision,
    }
    expect(host.invite(other.roomId)).toMatchObject({ code: 'forbidden' })
    expect(await host.kick(second.socket.id)).toMatchObject({
      code: 'member_missing',
    })
    expect(await host.handover(second.socket.id, target)).toMatchObject({
      code: 'invalid_media',
    })
    const published = vi.fn()
    second.handler('publish_file')(
      { requestId: other.requestId, revision: 0, file: film },
      published,
    )
    expect(published).toHaveBeenCalledWith(
      expect.objectContaining({ success: true }),
    )
    const secondRoom = roomStore.getRoom(other.roomId)!
    const play = {
      revision: secondRoom.media.revision,
      timestamp: 1,
      rate: 1,
      kind: 'play',
      state: 'playing',
    } as const
    const playback = secondRoom.media.playback
    host.handler('playback_command')(play)
    expect(secondRoom.media.playback).toBe(playback)
    second.handler('send_message')({ id: 'one', content: '本场' }, vi.fn())
    host.handler('clear_chat_history')()
    expect(secondRoom.messages).toHaveLength(1)
    success(host.join(other.roomId, { password: '1234' }))
    expect(await host.kick(second.socket.id)).toMatchObject({
      code: 'forbidden',
    })
    expect(await host.handover(second.socket.id, target)).toMatchObject({
      code: 'forbidden',
    })
    host.handler('clear_chat_history')()
    host.handler('playback_command')(play)
    expect(secondRoom.media.playback).toBe(playback)
    expect(secondRoom.messages).toHaveLength(1)
    expect(secondRoom.hostId).toBe(second.socket.id)
    expect(second.socket.disconnect).not.toHaveBeenCalled()
    host.handler('send_message')({ id: 'two', content: '换房后' }, vi.fn())
    expect(secondRoom.messages.at(-1)).toMatchObject({ content: '换房后' })
    expect(room.messages.some(m => m.content === '换房后')).toBe(false)
    second.handler('playback_command')(play)
    expect(secondRoom.media.playback?.state).toBe('playing')
  })
  it('移除断开连接、撤销恢复资格且同网新人受限，持凭据者可正常恢复', async () => {
    const { room, guest, host, io } = fixture()
    const peer = browser(io, 'peer')
    const peerSession = success(peer.join(room.id))
    success(guest.join(room.id))
    expect(await host.kick(guest.socket.id)).toEqual({ success: true })
    expect(guest.socket.emit).toHaveBeenCalledWith(
      'kicked',
      '您已被房主移出房间',
      'removed',
    )
    expect(guest.socket.disconnect).toHaveBeenCalledWith(true)
    expect(room.users.map(user => user.id)).toEqual(['host', 'peer'])
    expect(room.resumeTokens.has(guest.user.clientId)).toBe(false)
    expect(room.bannedClients.has(guest.user.clientId)).toBe(true)
    const fresh = browser(io, 'fresh')
    expect(fresh.join(room.id)).toMatchObject({ code: 'banned' })
    const recovered = browser(io, 'return')
    expect(
      recovered.join(room.id, { ...peer.user, session: peerSession }).success,
    ).toBe(true)
    vi.advanceTimersByTime(300_000)
    expect(fresh.join(room.id).success).toBe(true)
    expect(browser(io, 'removed').join(room.id, guest.user)).toMatchObject({
      code: 'banned',
    })
    expect(console.log).not.toHaveBeenCalled()
  })
})

it('计划更新前十五分钟可建房，最后五分钟直接建房也被拒绝，仍可加入活动房间', () => {
  const { room, guest, io } = fixture()
  roomStore.maintenanceDeadline = Date.now() + 1_200_000
  vi.advanceTimersByTime(899_999)
  expect(browser(io, 'early').create().success).toBe(true)
  vi.advanceTimersByTime(1)
  expect(guest.create()).toMatchObject({ success: false, code: 'maintenance' })
  expect(guest.join(room.id).success).toBe(true)
  roomStore.setDraining(false)
  expect(browser(io, 'late').create().success).toBe(true)
})

describe('调整系统设置', () => {
  it('新保护和空房按当前值同时起算，改短配置不截断原期限', () => {
    const { host, room } = fixture()
    const settings = room.writer.settings
    settings.hostRecoverySeconds = 10
    settings.emptyRoomMinutes = 2
    host.disconnect()
    settings.hostRecoverySeconds = 1
    settings.emptyRoomMinutes = 1
    vi.advanceTimersByTime(9999)
    expect(hostTransferTimers.has(room.id)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(hostTransferTimers.has(room.id)).toBe(false)
    vi.advanceTimersByTime(109999)
    expect(roomStore.getRoom(room.id)).toBe(room)
    vi.advanceTimersByTime(1)
    expect(roomStore.getRoom(room.id)).toBeUndefined()
  })
  it('修改免密期限只影响新签发的邀请，不改变旧邀请到期时间', () => {
    const { host, room } = fixture('1234')
    const original = success(host.invite(room.id))
    room.writer.settings.inviteMinutes = 1
    const fresh = success(host.invite(room.id))
    expect(fresh).toMatchObject({ minutes: 1 })
    room.writer.settings.inviteMinutes = 8
    vi.advanceTimersByTime(59999)
    expect(verifyToken(fresh.token!, room.instanceId)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(verifyToken(fresh.token!, room.instanceId)).toBe(false)
    expect(verifyToken(original.token!, room.instanceId)).toBe(true)
    vi.advanceTimersByTime(120000)
    expect(verifyToken(original.token!, room.instanceId)).toBe(false)
  })
  it('建房和入房各用独立的动态额度，修改时不清空滑动窗口', () => {
    const io = createMockServer()
    const writer = memoryWriter()
    const member = browser(io, 'limited', writer)
    const first = success(member.create())
    writer.settings.createsPerMinute = 1
    writer.settings.joinsPerMinute = 1
    expect(member.create()).toMatchObject({ code: 'rate_limited' })
    expect(member.join('wrong')).toMatchObject({ code: 'room_missing' })
    expect(member.join('wrong')).toMatchObject({ code: 'rate_limited' })
    writer.settings.joinsPerMinute = 2
    expect(member.join('wrong')).toMatchObject({ code: 'room_missing' })
    expect(member.join(first.roomId, { session: first }).success).toBe(true)
    vi.advanceTimersByTime(60000)
    expect(member.create().success).toBe(true)
  })
  it.each([9, 90])(
    '冷却 %i 秒与一分钟计数分开，到期可重试，期间调整设置不解除冷却',
    seconds => {
      const { room, guest } = fixture('1234')
      const settings = room.writer.settings
      settings.failuresPerMinute = 2
      settings.cooldownSeconds = seconds
      expect(guest.join(room.id, { token: 'bad' })).toMatchObject({
        code: 'invalid_invite',
      })
      expect(guest.join(room.id, { password: '4321' })).toMatchObject({
        code: 'password_cooldown',
        error: expect.stringContaining(seconds + ' 秒'),
      })
      settings.cooldownSeconds = 1
      settings.failuresPerMinute = 5
      vi.advanceTimersByTime(seconds * 1000 - 1)
      expect(guest.join(room.id, { password: '1234' })).toMatchObject({
        code: 'password_cooldown',
      })
      vi.advanceTimersByTime(1)
      success(guest.join(room.id, { password: '1234' }))
    },
  )
  it.each([
    [1, 2],
    [0, 2],
    [1, 0],
    [0, 0],
  ])(
    '移除时按 IP %i 分钟和昵称 %i 分钟独立限制，原身份仍不能恢复',
    async (ip, name) => {
      const { room, host, guest, io } = fixture()
      const settings = room.writer.settings
      settings.banIpMinutes = ip
      settings.banNameMinutes = name
      success(guest.join(room.id))
      success(await host.kick(guest.socket.id))
      settings.banIpMinutes = 5
      settings.banNameMinutes = 5
      const sameIp = browser(io, 'new')
      const sameName = browser(io, 'other')
      sameName.socket.handshake.address = '192.0.2.2'
      expect(sameIp.join(room.id).success).toBe(!ip)
      expect(sameName.join(room.id, { username: 'guest' }).success).toBe(!name)
      vi.advanceTimersByTime(60000)
      if (ip) success(sameIp.join(room.id))
      if (name) {
        expect(sameName.join(room.id, { username: 'guest' })).toMatchObject({
          code: 'banned',
        })
        vi.advanceTimersByTime(60000)
        success(sameName.join(room.id, { username: 'guest' }))
      }
      expect(guest.join(room.id)).toMatchObject({ code: 'banned' })
    },
  )
})

it('房主保护期间调短空房保留，最后一名访客离开和重启快照都不能截断原保护', () => {
  const { host, room, guest } = fixture()
  success(guest.join(room.id))
  const settings = room.writer.settings
  settings.hostRecoverySeconds = 180
  const deadline = Date.now() + 180000
  host.disconnect()
  vi.advanceTimersByTime(10000)
  settings.hostRecoverySeconds = 30
  settings.emptyRoomMinutes = 1
  expect(capture(room).expires).toBe(deadline)
  guest.disconnect()
  expect(room.emptyUntil).toBe(deadline)
  vi.advanceTimersByTime(169999)
  expect(hostTransferTimers.has(room.id)).toBe(true)
  expect(capture(room).expires).toBe(deadline)
})
