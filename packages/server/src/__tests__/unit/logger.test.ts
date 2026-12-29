import { afterEach, expect, it, vi } from 'vitest'
import type { ClientToServerEvents } from '@local-party/shared'
import { log } from '../../logger'
import { screening } from '../../sessions/screening'
import { registerRoomHandlers } from '../../socket/roomHandler'
import { roomStore } from '../../state/roomStore'
import { activeTransfers } from '../../state/transferState'
import {
  itemAt,
  createMockServer,
  createMockSocket,
  memoryWriter,
} from '../utils/testUtils'

afterEach(() => {
  vi.unstubAllEnvs()
  activeTransfers.clear()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

function records(level: 'info' | 'debug' | 'warn' | 'error' = 'info') {
  return vi.mocked(console[level]).mock.calls.map(([line]) => JSON.parse(line))
}

function setup() {
  const io = createMockServer()
  function connect() {
    const socket = Object.assign(createMockSocket(), {
      timeout: vi.fn().mockReturnThis(),
    })
    socket.emit.mockImplementation((name, _id, confirm) => {
      if (name === 'confirm_room') confirm(null, true)
    })
    io.sockets.sockets.set(socket.id, socket)
    registerRoomHandlers(
      io as unknown as Parameters<typeof registerRoomHandlers>[0],
      socket as unknown as Parameters<typeof registerRoomHandlers>[1],
      memoryWriter(),
    )
    const send = (
      event: keyof ClientToServerEvents | 'disconnect',
      ...args: unknown[]
    ) => socket.on.mock.calls.find(([name]) => name === event)![1](...args)
    return { socket, send }
  }
  const host = connect()
  const owner = { clientId: 'private-owner', username: 'private-name' }
  const created = vi.fn()
  host.send(
    'create_room',
    {
      ...owner,
      requestId: 'private-create',
      roomName: 'private-room',
      password: '8371',
    },
    created,
  )
  const { roomId, resumeToken, instanceId, requestId } = itemAt(
    created.mock.calls,
    0,
  )[0]
  expect(records()).toEqual([])
  host.send('room_received', requestId, true)
  const guest = connect()
  const member = {
    roomId,
    requestId: 'private-join',
    clientId: 'private-member',
    username: 'private-user',
  }
  return {
    host,
    guest,
    connect,
    member,
    resume: {
      ...owner,
      roomId,
      requestId: 'private-restore',
      session: { instanceId, resumeToken },
    },
  }
}

it('级别过滤只留下达到门槛的单行 JSON，未知设置回退到 info', () => {
  vi.stubEnv('LOG_LEVEL', ' WARN ')
  log('server.stopped')
  log('media.playback')
  const context = { code: 'room_full', token: 'private', message: 'private' }
  log('request.rejected', context)
  log('server.stop_timeout')
  expect(records()).toEqual([])
  expect(records('debug')).toEqual([])
  expect(records('warn')).toEqual([
    {
      time: new Date().toISOString(),
      level: 'warn',
      event: 'request.rejected',
      message: '操作被拒绝',
      code: 'room_full',
    },
  ])
  expect(records('error')[0].level).toBe('error')
  vi.stubEnv('LOG_LEVEL', 'invalid')
  log('server.stopped')
  log('media.playback')
  expect(records()).toHaveLength(1)
  expect(records('debug')).toEqual([])
})

it('建房、拒绝加入、短断恢复、交接和回收使用同一房间编号并保留房号与昵称', () => {
  const { host, guest, connect, member, resume } = setup()
  const { sessionId } = records()[0]
  expect(sessionId).toBe(resume.session.instanceId)
  guest.send('join_room', member, vi.fn())
  guest.send('join_room', { ...member, password: 'private-wrong' }, vi.fn())
  guest.send('join_room', { ...member, token: 'private-invite' }, vi.fn())
  expect(records('warn')).toMatchObject([
    { sessionId, action: 'join_room', code: 'wrong_password' },
    { sessionId, action: 'join_room', code: 'invalid_invite' },
  ])
  guest.send('join_room', { ...member, password: '8371' }, vi.fn())
  guest.send('room_received', member.requestId, true)
  host.send('disconnect', 'ping timeout')
  const restored = connect()
  restored.send('join_room', resume, vi.fn())
  restored.send('room_received', resume.requestId, true)
  vi.advanceTimersByTime(60_000)
  expect(records()).toMatchObject([
    { event: 'room.created', sessionId, member: 1 },
    { event: 'room.joined', sessionId, member: 2, members: 2 },
    {
      event: 'room.left',
      sessionId,
      member: 1,
      reason: 'ping timeout',
      recoveryMs: 60_000,
    },
    { event: 'room.resumed', sessionId, member: 1, host: true },
  ])
  restored.send('leave_room', resume.requestId)
  vi.advanceTimersByTime(0)
  expect(records()).toContainEqual(
    expect.objectContaining({
      sessionId,
      event: 'room.host_changed',
      member: 2,
    }),
  )
  guest.send('leave_room', member.requestId)
  vi.advanceTimersByTime(300_000)
  expect(records().pop()).toMatchObject({ sessionId, event: 'room.expired' })
  expect(records()[0]).toMatchObject({
    roomCode: resume.roomId,
    roomName: 'private-room',
    memberName: 'private-name',
  })
  const output = JSON.stringify([...records(), ...records('warn')])
  for (const secret of [
    'private-owner',
    'private-member',
    'private-request',
    'private-invite',
    'private-wrong',
    '"8371"',
    '127.0.0.1',
    resume.session.resumeToken,

    host.socket.id,
  ])
    expect(output).not.toContain(secret)
})

it('未收到最终确认时记录席位超时，不报告加入成功', () => {
  const { guest, member } = setup()
  guest.send('join_room', { ...member, password: '8371' }, vi.fn())
  const session = screening(roomStore.getRoom(member.roomId)!)
  expect(session.live(false)).toMatchObject({
    peak: 1,
    online: 1,
    members: [{ confirmed: true }, { confirmed: false }],
  })
  vi.advanceTimersByTime(10_000)
  expect(session.events.map(e => e.kind)).toEqual(['created', 'unconfirmed'])
  expect(session.events.at(-1)).toMatchObject({
    member: 'B',
    departure: 'timeout',
  })
  expect(session.summary.peak).toBe(1)
  expect(records()).toMatchObject([
    { event: 'room.created' },
    { event: 'room.left', member: 2, reason: 'timeout' },
  ])
})

it('debug 仅记录离散播放，按邀请跟踪分享，保留失败原文，省略聊天、心跳、文件和信令', () => {
  vi.stubEnv('LOG_LEVEL', 'debug')
  const { host, guest, member } = setup()
  guest.send('join_room', { ...member, password: '8371' }, vi.fn())
  guest.send('room_received', member.requestId, true)
  const file = {
    fileName: 'private.mp4',
    fileSize: 12345678,
    fileHash: 'a'.repeat(64),
  }
  host.send(
    'publish_file',
    { file, requestId: 'private-create', revision: 0 },
    vi.fn(),
  )
  const command = { revision: 1, timestamp: 0, rate: 1, state: 'playing' }
  host.send('playback_command', { ...command, kind: 'play' })
  host.send('playback_command', {
    ...command,
    kind: 'heartbeat',
    afterSequence: 1,
  })
  guest.send('update_follow_state', { status: 'paused', revision: 1 })
  guest.send('update_follow_state', { status: 'paused', revision: 1 })
  guest.send('send_message', { id: 'chat', content: 'private-text' }, vi.fn())
  guest.send('measure_latency', vi.fn())
  const id = 'private-transfer'
  host.send(
    'send_transfer_offer',
    {
      name: file.fileName,
      size: file.fileSize,
      sha256: file.fileHash,
      type: 'video/mp4',
    },
    1,
    [{ id, receiverId: guest.socket.id }],
    vi.fn(),
  )
  guest.send('accept_transfer', id)
  host.send('send_transfer_description', id, {
    round: 0,
    type: 'offer',
    sdp: 'private-sdp',
  })
  const ice = {
    round: 0,
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: null,
  }
  guest.send('send_ice_candidate', id, {
    ...ice,
    candidate: 'private-ice typ srflx',
  })
  host.send('send_transfer_description', id, {
    round: 0,
    type: 'answer',
    sdp: 'private-sdp',
  })
  host.send('send_ice_candidate', id, { ...ice, candidate: '' })
  guest.send('end_transfer', id, {
    status: 'failed',
    step: 'connecting',
    failure: 'timeout',
    checkpoint: 'description',
    reason: 'private-reason',
    details: 'private-details',
  })
  const { sessionId, taskId } = records().find(
    entry => entry.event === 'transfer.offered',
  )
  expect(taskId).toMatch(/^[a-f0-9]{20}$/)
  expect(records().map(entry => entry.event)).toEqual([
    'room.created',
    'room.joined',
    'media.changed',
    'transfer.offered',
    'transfer.queued',
    'transfer.started',
  ])
  expect(records('debug')).toMatchObject([
    { event: 'media.playback', action: 'play', sequence: 1, sessionId },
    { event: 'media.follow', state: 'paused', member: 2, sessionId },
  ])
  expect(records('warn')).toMatchObject([
    {
      event: 'transfer.failed',
      message: '直连超时，双方未完成连接协商',
      sessionId,
      taskId,
      phase: 'active',
      senderName: 'private-name',
      receiverName: 'private-user',
      sender: 1,
      receiver: 2,
      trigger: 'receiver',
      checkpoint: 'description',
      offerForwarded: true,
      answerForwarded: false,
      senderCandidates: 0,
      receiverCandidates: 1,
      receiverMappedRound: 0,
    },
  ])
  const output = JSON.stringify([
    ...records(),
    ...records('debug'),
    ...records('warn'),
  ])
  expect(records('warn')[0].diagnosis).toMatchObject({
    failureReason: 'private-reason',
    failureDetails: 'private-details',
  })
  expect(output).not.toMatch(/private(?!-room|-name|-user|-reason|-details)/)
  expect(output).not.toContain(file.fileHash)
  expect(output).not.toContain('"fileSize"')
})

it('改名只记一次，换行与引号保留在同一行 JSON，后续离开使用新昵称', () => {
  const { host } = setup()
  const name = '星"\n星'
  host.send('update_nickname', name, vi.fn())
  host.send('update_nickname', name, vi.fn())
  host.send('disconnect', 'ping timeout')
  expect(records().filter(e => e.event === 'room.renamed')).toMatchObject([
    { previousName: 'private-name', memberName: name, member: 1 },
  ])
  expect(records().at(-1)).toMatchObject({
    event: 'room.left',
    memberName: name,
  })
  expect(
    vi.mocked(console.info).mock.calls.every(([line]) => !line.includes('\n')),
  ).toBe(true)
})
