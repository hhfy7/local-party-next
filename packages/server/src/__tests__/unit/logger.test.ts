import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ClientToServerEvents } from '@local-party/shared'
import { log } from '../../logger'
import { registerRoomHandlers } from '../../socket/roomHandler'
import { roomStore } from '../../state/roomStore'
import { activeTransfers } from '../../state/transferState'
import { createMockServer, createMockSocket } from '../utils/testUtils'

beforeEach(() => {
  vi.stubEnv('LOG_LEVEL', 'info')
})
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
    const socket = createMockSocket()
    io.sockets.sockets.set(socket.id, socket)
    registerRoomHandlers(
      io as unknown as Parameters<typeof registerRoomHandlers>[0],
      socket as unknown as Parameters<typeof registerRoomHandlers>[1],
    )
    const send = (
      event: keyof ClientToServerEvents | 'disconnect',
      ...args: unknown[]
    ) => socket.on.mock.calls.find(([name]) => name === event)![1](...args)
    return { socket, send }
  }
  const host = connect()
  const owner = { clientId: 'private-owner', username: 'private-name' }
  host.send(
    'create_room',
    { ...owner, roomName: 'private-room', password: '8371' },
    vi.fn(),
  )
  const { roomId, resumeToken } = host.socket.emit.mock.calls[0][1]
  const guest = connect()
  const member = {
    roomId,
    clientId: 'private-member',
    username: 'private-user',
  }
  return {
    host,
    guest,
    connect,
    member,
    resume: { ...owner, roomId, resumeToken },
  }
}

it('级别过滤只留下达到门槛的单行 JSON，未知设置回退到 info', () => {
  vi.stubEnv('LOG_LEVEL', ' WARN ')
  log('server.stopped')
  log('transfer.queued')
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
  log('transfer.queued')
  expect(records()).toHaveLength(1)
  expect(records('debug')).toEqual([])
})

it('建房、拒绝加入、短断恢复、交接和回收使用同一匿名房间编号', () => {
  const { host, guest, connect, member, resume } = setup()
  const { room } = records()[0]
  expect(room).toMatch(/^[a-f0-9]{12}$/)
  guest.send('join_room', member, vi.fn())
  guest.send('join_room', { ...member, password: 'private-wrong' }, vi.fn())
  guest.send('join_room', { ...member, token: 'private-invite' }, vi.fn())
  expect(records('warn')).toMatchObject([
    { room, action: 'join_room', code: 'wrong_password' },
    { room, action: 'join_room', code: 'invalid_invite' },
  ])
  guest.send('join_room', { ...member, password: '8371' }, vi.fn())
  host.send('disconnect', 'ping timeout')
  const restored = connect()
  restored.send('join_room', resume, vi.fn())
  vi.advanceTimersByTime(5000)
  expect(records()).toMatchObject([
    { event: 'room.created', room, member: 1 },
    { event: 'room.joined', room, member: 2, members: 2 },
    {
      event: 'room.left',
      room,
      member: 1,
      reason: 'ping timeout',
      recoveryMs: 5000,
    },
    { event: 'room.resumed', room, member: 1, host: true },
  ])
  restored.send('leave_room')
  vi.advanceTimersByTime(0)
  expect(records()).toContainEqual(
    expect.objectContaining({ room, event: 'room.host_changed', member: 2 }),
  )
  guest.send('leave_room')
  vi.advanceTimersByTime(300_000)
  expect(records().pop()).toMatchObject({ room, event: 'room.expired' })
  const output = JSON.stringify([...records(), ...records('warn')])
  for (const secret of [
    'private-',
    '"8371"',
    '127.0.0.1',
    resume.resumeToken,
    JSON.stringify(resume.roomId),
    host.socket.id,
  ])
    expect(output).not.toContain(secret)
})

it('debug 仅记录离散播放，按邀请跟踪分享，省略聊天、心跳、文件、信令和失败原文', () => {
  vi.stubEnv('LOG_LEVEL', 'debug')
  const { host, guest, member } = setup()
  guest.send('join_room', { ...member, password: '8371' }, vi.fn())
  const file = {
    fileName: 'private.mp4',
    fileSize: 12345678,
    fileHash: 'a'.repeat(64),
  }
  host.send('update_media', { file, duration: 20 })
  const command = { revision: 1, timestamp: 0, rate: 1, state: 'playing' }
  host.send('playback_command', { ...command, kind: 'play' })
  host.send('playback_command', { ...command, kind: 'heartbeat' })
  guest.send('update_follow_state', 'local')
  guest.send('update_follow_state', 'local')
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
    type: 'offer',
    sdp: 'private-sdp',
  })
  guest.send('send_ice_candidate', id, { candidate: 'private-ice' })
  guest.send('end_transfer', id, {
    status: 'failed',
    reason: 'private-reason',
    details: 'private-details',
  })
  const { room, transfer } = records().find(
    entry => entry.event === 'transfer.offered',
  )
  expect(transfer).toMatch(/^[a-f0-9]{12}$/)
  expect(records().map(entry => entry.event)).toEqual([
    'room.created',
    'room.joined',
    'media.changed',
    'transfer.offered',
    'transfer.started',
  ])
  expect(records('debug')).toMatchObject([
    { event: 'media.playback', action: 'play', sequence: 1, room },
    { event: 'media.follow', state: 'local', member: 2, room },
    { event: 'transfer.queued', room, transfer },
  ])
  expect(records('warn')).toMatchObject([
    {
      event: 'transfer.failed',
      room,
      transfer,
      phase: 'active',
      trigger: 'receiver',
    },
  ])
  const output = JSON.stringify([
    ...records(),
    ...records('debug'),
    ...records('warn'),
  ])
  expect(output).not.toContain('private')
  expect(output).not.toContain(file.fileHash)
  expect(output).not.toContain('"fileSize"')
})
