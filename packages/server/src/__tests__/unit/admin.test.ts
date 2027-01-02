import { afterEach, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { database } from '../../storage/database'
import { type Journal, openJournal } from '../../storage/journal'
import { closeRoom, dashboard } from '../../admin/rooms'
import { shutdownRooms } from '../../state/roomLifecycle'
import { receiveDiagnostic } from '../../socket/diagnostic'
import { screening } from '../../sessions/screening'
import { roomStore } from '../../state/roomStore'
import { generateRecordId } from '../../utils/idGenerator'
import { resetMedia, recordPlayback } from '../../state/media'
import {
  activeTransfers,
  enqueueTransfer,
  finishTransfer,
  inviteTransfer,
  promoteTransfers,
} from '../../state/transferState'
import { registerAuthHandlers } from '../../socket/handlers/authHandler'
import {
  itemAt,
  buildMockRoom,
  buildMockUser,
  createMockSocket,
} from '../utils/testUtils'
import type {
  User,
  RoomReply,
  HistoryPage,
  CloseRequest,
  CloseRecord,
} from '@local-party/shared'

let journal: Journal | undefined
const dirs: string[] = []
const filters = { from: 0, to: Number.MAX_SAFE_INTEGER, offset: 0 }
function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'local-party-'))
  dirs.push(dir)
  return join(dir, 'party.sqlite')
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
  roomStore.setDraining(false)
  activeTransfers.clear()
  await journal?.close()
  journal = undefined
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})
function setup() {
  const member = () =>
    buildMockUser({ roomId: 'ABCDE', followState: 'following' })
  const users = [member(), member(), member(), member()] satisfies [
    User,
    User,
    User,
    User,
  ]
  const room = roomStore.createRoom(
    buildMockRoom({
      ...(journal && { writer: journal }),
      instanceId: generateRecordId(),
      id: 'ABCDE',
      users,
      hostId: users[0].id,
    }),
  )
  const session = screening(room)
  const emit = vi.fn(),
    socketsLeave = vi.fn()
  const io = {
    to: () => ({ emit }),
    in: () => ({ socketsLeave }),
    sockets: { sockets: new Map() },
  } as unknown as Parameters<typeof closeRoom>[0]
  const request = (): CloseRequest => ({
    reason: 'support',
    sessionId: session.id,
    impact: session.live(false).impact,
    operation: 'a'.repeat(32),
  })
  return { io, emit, socketsLeave, session, room, users, request }
}

it('独占文件，异常退出后不重放关房，按发现时间清理场次并独立保留操作', () => {
  const file = tempFile()
  const run = database(file)
  run({ kind: 'start' })
  const other = database(file)
  expect(() => other({ kind: 'start' })).toThrow(/locked/)
  other({ kind: 'stop' })
  const { session } = setup()
  const sessionId = session.id
  const now = Date.now()
  const change = { session: session.summary }
  run({ kind: 'create', change })
  run({
    kind: 'save',
    changes: [
      {
        ...change,
        task: {
          taskId: 't',
          transferLogRef: null,
          sender: 'A',
          receiver: 'B',
          started: now,
          updated: now,
          status: 'queued',
          step: 'queued',
          failure: null,
          side: null,
        },
      },
    ],
  })
  const record: CloseRecord = {
    sessionId,
    at: now,
    people: 4,
    tasks: 1,
    result: 'pending',
    operation: 'close',
    reason: 'abuse',
  }
  run({ kind: 'intent', record })
  expect(run({ kind: 'intent', record })).toEqual(record)
  run({ kind: 'stop' })
  const day = 86400000
  vi.setSystemTime(now + day)
  const restart = database(file)
  restart({ kind: 'start' })
  const history = () =>
    restart({
      kind: 'history',
      filters: { ...filters, sessionId },
    }) as unknown as HistoryPage
  expect(history()).toMatchObject({
    selected: { reason: 'interrupted', ended: null, lastActive: now },
    operations: [{ result: 'unknown' }],
    tasks: [{ status: 'interrupted' }],
  })
  vi.setSystemTime(now + 7 * day)
  restart({ kind: 'cleanup' })
  expect(history().selected).toBeTruthy()
  vi.setSystemTime(now + 8 * day)
  restart({ kind: 'cleanup' })
  expect(history()).toMatchObject({
    selected: null,
    tasks: [],
    events: [],
    operations: [{ operation: 'close' }],
  })
  vi.setSystemTime(now + 30 * day)
  restart({ kind: 'cleanup' })
  expect(history().operations).toEqual([])
  restart({ kind: 'stop' })
})

it('不能用空库覆盖未知的数据库版本', async () => {
  const file = tempFile()
  const db = new DatabaseSync(file)
  db.exec('PRAGMA user_version=42')
  db.close()
  await expect(openJournal(file)).rejects.toThrow(/版本/)
  expect(journal).toBeUndefined()
  const check = new DatabaseSync(file)
  expect(check.prepare('PRAGMA user_version').get()?.user_version).toBe(42)
  check.close()
})

it('只认同场同版本递增的本人反馈，房主等待只算一次，缺报不算恢复', () => {
  const {
    session,
    users: [host, guest],
    room,
  } = setup()
  const file = { fileName: 'private', fileSize: 100, fileHash: 'h' }
  resetMedia(room, { kind: 'file', file })
  const revision = room.media.revision
  for (const user of [host, guest])
    Object.assign(user, {
      matchedRevision: revision,
      playbackStatus: 'ready',
      followState: 'following',
    })
  const input = receiveDiagnostic(guest.id)
  const report = {
    kind: 'player' as const,
    seq: 1,
    revision,
    sessionId: session.id,
    playing: true,
    issue: null,
  }
  const playback = (state: 'playing' | 'waiting' | 'paused') => {
    recordPlayback(room, {
      kind: 'heartbeat',
      afterSequence: room.media.playback!.sequence,
      timestamp: 0,
      rate: 1,
      revision,
      state,
    })
    session.playback.hostUpdate()
  }
  playback('paused')
  input(report)
  expect(session.summary.together).toBeNull()
  playback('playing')
  input({ ...report, seq: 2, sessionId: 'other' })
  input({ ...report, seq: 2, revision: 0 })
  input(report)
  expect(session.summary.together).toBeNull()
  input({
    ...report,
    seq: 2,
    sample: {
      position: 15,
      offset: -1,
      sequence: room.media.playback!.sequence,
    },
  })
  expect(session.live(false).members[1]?.sample).toMatchObject({
    position: 15,
    offset: -1,
  })
  expect(session.summary.together).toBe(Date.now())
  playback('waiting')
  expect(session.live(false).members[1]?.sample).toBeUndefined()
  input({ ...report, seq: 3, playing: false, issue: 'buffering' })
  vi.advanceTimersByTime(2001)
  session.tick(Date.now())
  expect(session.live(false).members.map(m => m.issue)).toEqual([
    'buffering',
    undefined,
    undefined,
    undefined,
  ])
  playback('playing')
  input({ ...report, seq: 4, playing: false, issue: 'buffering' })
  input({ ...report, seq: 5, playing: false, issue: 'buffering' })
  vi.advanceTimersByTime(91000)
  playback('playing')
  session.tick(Date.now())
  expect(session.live(false)).toMatchObject({ missing: true, attention: false })
  expect(
    session.events
      .filter(e => e.kind === 'buffering')
      .map(e => [e.member, e.outcome]),
  ).toEqual([
    ['A', 'started'],
    ['A', 'recovered'],
    ['B', 'started'],
    ['B', 'unknown'],
  ])
})

it('临时暂停期间迟到的缓冲、漂移和播放反馈不计故障或共同开播，恢复跟随后才记录共同开播', () => {
  const {
    session,
    room,
    users: [host, guest],
  } = setup()
  resetMedia(room, {
    kind: 'file',
    file: { fileName: 'film', fileHash: 'digest', fileSize: 100 },
  })
  const revision = room.media.revision
  for (const user of [host, guest])
    Object.assign(user, { matchedRevision: revision, playbackStatus: 'ready' })
  guest.followState = 'paused'
  const heartbeat = () => {
    recordPlayback(room, {
      kind: 'heartbeat',
      afterSequence: room.media.playback!.sequence,
      revision,
      state: 'playing',
      timestamp: 0,
      rate: 1,
    })
    session.playback.hostUpdate()
  }
  const input = receiveDiagnostic(guest.id)
  const report = {
    sessionId: session.id,
    revision,
    kind: 'player' as const,
    playing: true,
    issue: null,
  }
  heartbeat()
  input({ ...report, seq: 1, issue: 'buffering', playing: false })
  input({ ...report, seq: 2, issue: 'drift' })
  input({ ...report, seq: 3 })
  vi.advanceTimersByTime(90_000)
  heartbeat()
  session.tick(Date.now())
  expect(session.live(false)).toMatchObject({
    attention: false,
    missing: false,
    together: null,
  })
  expect(session.events.filter(e => e.member === 'B')).toHaveLength(0)

  guest.followState = 'following'
  input({ ...report, seq: 4 })
  expect(session.summary.together).toBe(Date.now())
})

it('排队时不判断停滞，停滞由接收方写入反馈确认，终态拒绝迟到的进度', () => {
  const {
    session,
    room,
    users: [host, guest, other],
  } = setup()
  session.transfers.invite(
    { taskId: generateRecordId(), id: 'invite' },
    host,
    guest,
    100,
  )
  session.transfers.step('invite', 'queued')
  const data = {
    kind: 'receive' as const,
    seq: 1,
    sessionId: session.id,
    revision: room.media.revision,
    transferId: 'invite',
    step: 'transferring' as const,
    bytes: 3,
    stalled: true,
  }
  session.report(guest, data)
  expect(session.live(false).attention).toBe(false)
  session.transfers.step('invite', 'connecting')
  session.report(other, data)
  expect(session.live(false).attention).toBe(false)
  session.report(guest, data)
  expect(session.live(false)).toMatchObject({
    attention: true,
    tasks: [{ percent: 3 }],
  })
  session.report(guest, { ...data, bytes: 4, stalled: false })
  expect(session.live(false).attention).toBe(false)
  session.transfers.finish('invite', { status: 'completed' })
  session.report(guest, data)
  expect(session.live(false).tasks).toHaveLength(0)
})

it('续传总进度含复用部分，首次写入和速度只统计新数据', () => {
  const {
    session,
    room,
    users: [host, guest],
  } = setup()
  const report = {
    seq: 1,
    kind: 'receive' as const,
    sessionId: session.id,
    revision: room.media.revision,
    transferId: 'resume',
    step: 'transferring' as const,
    bytes: 3072,
    reused: 3072,
    stalled: false,
  }
  session.transfers.invite(
    { taskId: generateRecordId(), id: report.transferId },
    host,
    guest,
    4096,
  )
  session.transfers.step(report.transferId, 'connecting')
  session.report(guest, { ...report, reused: 4096 })
  expect(session.live(false).tasks[0]?.percent).toBeUndefined()
  session.report(guest, { ...report, seq: 2 })
  const task = session.live(false).tasks[0]
  expect(task?.percent).toBe(75)
  expect(task?.diagnosis?.writtenAt).toBeUndefined()
  vi.advanceTimersByTime(1000)
  session.report(guest, { ...report, seq: 3, bytes: 3584, arrived: true })
  expect(session.live(false).tasks[0]).toMatchObject({
    speed: 512,
    diagnosis: { writtenAt: Date.now(), arrivedAt: Date.now() },
  })
})

it('收齐字节后仍在等本机保存，提交和房间确认分开记，迟到的写入进度不能回退状态', () => {
  const {
    session,
    room,
    users: [host, guest],
  } = setup()
  const report = {
    seq: 2,
    kind: 'receive' as const,
    sessionId: session.id,
    revision: room.media.revision,
    transferId: 'save',
    step: 'confirming' as const,
    bytes: 4096,
    stalled: false,
  }
  const { transfers } = session
  transfers.invite(
    { taskId: generateRecordId(), id: report.transferId },
    host,
    guest,
    report.bytes,
  )
  transfers.step(report.transferId, 'connecting')
  session.report(guest, report)
  expect(transfers.live()[0]).toMatchObject({ percent: 99, step: 'confirming' })
  expect(transfers.live()[0]?.diagnosis?.committedAt).toBeUndefined()

  vi.advanceTimersByTime(1000)
  session.report(guest, { ...report, seq: 3, committed: true })
  const committedAt = Date.now()
  vi.advanceTimersByTime(1000)
  session.report(guest, {
    ...report,
    seq: 1,
    step: 'transferring',
    stalled: true,
  })
  expect(transfers.live()[0]).toMatchObject({
    step: 'confirming',
    stalled: false,
    percent: 99,
    diagnosis: { committedAt },
  })
  const saved = transfers.finish(report.transferId, { status: 'completed' })
  expect(saved?.diagnosis).toMatchObject({ percent: 100, committedAt })
})

it.each(['定时检查先到', '新反馈先到'])(
  '接收反馈满 30 秒过期，%s也不能把停滞记成恢复',
  order => {
    const {
      session,
      room,
      users: [host, guest],
    } = setup()
    const report = {
      seq: 1,
      kind: 'receive' as const,
      sessionId: session.id,
      revision: room.media.revision,
      transferId: 'invite',
      step: 'transferring' as const,
      bytes: 3,
      stalled: true,
    }
    session.transfers.invite(
      { taskId: generateRecordId(), id: report.transferId },
      host,
      guest,
      100,
    )
    session.transfers.step(report.transferId, 'connecting')
    session.report(guest, report)
    vi.advanceTimersByTime(29_999)
    session.tick(Date.now())
    expect(session.live(false).tasks).toMatchObject([
      { stalled: true, stale: false },
    ])

    vi.advanceTimersByTime(1)
    const beforeRead = session.events.length
    expect(session.live(false)).toMatchObject({
      attention: false,
      missing: true,
      tasks: [{ stalled: false, stale: true, percent: 3 }],
    })
    expect(session.events).toHaveLength(beforeRead)
    if (order === '定时检查先到') {
      session.tick(Date.now())
      expect(session.live(false).tasks).toMatchObject([
        { stalled: false, stale: true },
      ])
    }
    session.report(guest, { ...report, seq: 2, bytes: 4, stalled: false })
    session.tick(Date.now())
    expect(session.live(false)).toMatchObject({
      missing: false,
      tasks: [{ percent: 4, stale: false }],
    })
    expect(session.live(false).tasks[0]?.speed).toBeUndefined()
    expect(
      session.events
        .filter(e => e.kind === 'stalled' || e.kind === 'missing')
        .map(e => [e.kind, e.outcome]),
    ).toEqual([
      ['stalled', 'started'],
      ['stalled', 'unknown'],
      ['missing', 'started'],
      ['missing', 'recovered'],
    ])
    vi.advanceTimersByTime(1000)
    session.report(guest, { ...report, seq: 3, bytes: 14, stalled: false })
    expect(session.live(false).tasks[0]?.speed).toBe(10)
  },
)

async function sharingRoom() {
  const context = setup()
  const { session, room, io, users, emit } = context
  await session.create()
  for (const receiver of users.slice(1)) {
    inviteTransfer(io, room, receiver.id, users[0], receiver, 1024)
    enqueueTransfer(io, activeTransfers.get(receiver.id)!)
    promoteTransfers(io, room.id)
  }
  expect([...activeTransfers.values()].map(t => t.phase)).toEqual([
    'active',
    'active',
    'queued',
  ])
  emit.mockClear()
  return context
}

it('停服保留各分享中断前的阶段，排队者不递补，过期邀请和迟到的完成不能重写历史', async () => {
  journal = await openJournal(':memory:')
  const { room, session, users, io, emit, socketsLeave } = await sharingRoom()
  const invited = buildMockUser({ roomId: room.id })
  room.users.push(invited)
  inviteTransfer(io, room, invited.id, users[0], invited, 1024)
  const ids = [...activeTransfers.values()].map(t => t.taskId)
  const first = activeTransfers.get(users[1].id)!
  const other = roomStore.createRoom(buildMockRoom({ id: 'OTHER' }))
  const elsewhere = { ...first, id: 'elsewhere', roomId: other.id }
  activeTransfers.set(elsewhere.id, elsewhere)

  await shutdownRooms(io, journal)
  expect([...activeTransfers.keys()]).toEqual(['elsewhere'])
  expect(socketsLeave).toHaveBeenCalledExactlyOnceWith(room.id)
  finishTransfer(io, first, { status: 'completed' }, 'receiver')
  vi.advanceTimersByTime(120001)
  expect(emit).not.toHaveBeenCalled()
  // A suspended session is still live. Its tasks remain searchable by number.
  const tasks = await Promise.all(ids.map(id => journal!.liveTask(id)))
  expect(tasks.map(t => [t?.task.step, t?.task.status])).toEqual([
    ['connecting', 'interrupted'],
    ['connecting', 'interrupted'],
    ['queued', 'interrupted'],
    ['invited', 'interrupted'],
  ])
  const page = await journal.history({ ...filters, selected: session.id })
  expect(page.selected).toBeNull()
  expect(page.operations).toEqual([])
})

it('双人并发发送和第三人排队时只关房一次，无递补，旧操作不影响同号新场', async () => {
  journal = await openJournal(':memory:')
  const { session, room, io, emit, request, users, socketsLeave } =
    await sharingRoom()
  const req = request()
  const results = await Promise.all([
    closeRoom(io, journal, req),
    closeRoom(io, journal, { ...req, operation: 'b'.repeat(32) }),
  ])
  expect(results[0]).toEqual(results[1])
  expect(results[0]).toMatchObject({ tasks: 3, people: 4, result: 'closed' })
  expect(activeTransfers.size).toBe(0)
  expect(emit.mock.calls.map(c => c[0])).toEqual([
    ...Array(6).fill('transfer_ended'),
    'room_closed',
  ])
  const ended = vi
    .mocked(console.info)
    .mock.calls.map(([line]) => JSON.parse(line))
    .filter(entry => entry.event === 'transfer.ended')
  expect(ended.map(entry => entry.trigger)).toEqual(
    Array(3).fill('admin_close'),
  )
  expect(socketsLeave).toHaveBeenCalledOnce()
  expect(roomStore.findRoomByUserSocketId(users[0].id)).toBeUndefined()
  const next = setup()
  await next.session.create()
  expect(await closeRoom(io, journal, req)).toEqual(results[0])
  expect(roomStore.getRoom(room.id)).toBe(next.room)
  const page = await journal.history({ ...filters, selected: session.id })
  expect(page.operations).toHaveLength(1)
  expect(page.tasks.map(t => t.status)).toEqual([
    'cancelled',
    'cancelled',
    'cancelled',
  ])
  expect(page.selected).toMatchObject({
    roomName: room.name,
    roomCode: room.id,
  })
})

it('同号重建后重试旧场关房，换操作号仍返回原结果，复用旧操作号不能关新场', async () => {
  journal = await openJournal(':memory:')
  const first = setup()
  await first.session.create()
  const previous = first.request()
  const closed = await closeRoom(first.io, journal, previous)
  expect(closed?.result).toBe('closed')
  const next = setup()
  await next.session.create()
  const write = vi.spyOn(journal, 'intent')
  expect(
    await closeRoom(next.io, journal, {
      ...previous,
      operation: 'b'.repeat(32),
    }),
  ).toEqual(closed)
  expect(await closeRoom(next.io, journal, next.request())).toBeNull()
  expect(write).not.toHaveBeenCalled()
  expect(next.socketsLeave).not.toHaveBeenCalled()
  expect(roomStore.getRoom(next.room.id)).toBe(next.room)
})

it.each(['同场', '其他场次'])(
  '查重后落盘前%s已占用操作号，不得再次执行关房',
  async origin => {
    journal = await openJournal(':memory:')
    const { session, room, request, io, socketsLeave } = setup()
    await session.create()
    const other = screening(
      buildMockRoom({ instanceId: generateRecordId(), writer: journal }),
    )
    await other.create()
    const req = request()
    const existing: CloseRecord = {
      operation: req.operation,
      sessionId: origin === '同场' ? session.id : other.id,
      result: 'pending',
      reason: 'abuse',
      people: 1,
      tasks: 0,
      at: Date.now(),
    }
    const store = journal.intent.bind(journal)
    vi.spyOn(journal, 'intent').mockImplementationOnce(async incoming => {
      await store(existing)
      return store(incoming)
    })
    expect(await closeRoom(io, journal, req)).toEqual(
      origin === '同场' ? existing : null,
    )
    expect(await journal.lookup(req.operation)).toEqual(existing)
    expect(roomStore.getRoom(room.id)).toBe(room)
    expect(socketsLeave).not.toHaveBeenCalled()
  },
)

it('停服时快照写入失败必须报告，其他存储实例的房间保持在线', async () => {
  journal = await openJournal(':memory:')
  const { session, room, io, socketsLeave } = setup()
  await session.create()
  const other = roomStore.createRoom(buildMockRoom({ id: 'OTHER' }))
  vi.spyOn(journal, 'checkpoint').mockResolvedValueOnce(false)
  await expect(shutdownRooms(io, journal)).rejects.toThrow('无法保存房间进度')
  expect(socketsLeave).toHaveBeenCalledOnce()
  expect(roomStore.getRoom(room.id)).toBeUndefined()
  expect(roomStore.getRoom(other.id)).toBe(other)
  expect(screening(other).closing).toBe(false)
})

it('意图落盘后即使人数未变，换人也需重新确认，同一人重新分享亦然', async () => {
  journal = await openJournal(':memory:')
  const { session, room, io, request, users, emit, socketsLeave } = setup()
  await session.create()
  const old = journal.intent.bind(journal)
  vi.spyOn(journal, 'intent').mockImplementationOnce(async r => {
    const result = await old(r)
    roomStore.removeMember(room, users[3].id)
    roomStore.addMember(room, buildMockUser())
    return result
  })
  const before = request()
  const changed = await closeRoom(io, journal, before)
  expect(changed).toMatchObject({
    operation: before.operation,
    result: 'changed',
    people: 4,
  })
  expect(await journal.lookup(before.operation)).toEqual(changed)
  // A retry with the old operation number cannot close the replacement group.
  expect(await closeRoom(io, journal, request())).toEqual(changed)
  expect(emit).not.toHaveBeenCalled()
  expect(socketsLeave).not.toHaveBeenCalled()
  session.transfers.invite(
    { taskId: generateRecordId(), id: 'first' },
    users[0],
    users[1],
    99,
  )
  const original = { ...request(), operation: 'b'.repeat(32) }
  session.transfers.finish('first', { status: 'cancelled' })
  session.transfers.invite(
    { taskId: generateRecordId(), id: 'retry' },
    users[0],
    users[1],
    99,
  )
  expect(await closeRoom(io, journal, original)).toBeNull()
  expect(roomStore.getRoom(room.id)).toBe(room)
})

function confirmedSocket(id?: string) {
  const socket = Object.assign(createMockSocket(id ? { id } : {}), {
    timeout: vi.fn().mockReturnThis(),
  })
  socket.emit.mockImplementation((name, _id, confirm) => {
    if (name === 'confirm_room') confirm(null, true)
  })
  return socket
}
function failNextWrite() {
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementationOnce(() => {
    throw Error('disk full')
  })
}
it('SQLite 正在提交时撤销建房，迟到的写入不能切换原场或占用新房', async () => {
  journal = await openJournal(':memory:')
  const { session, room, users, io } = setup()
  await session.create()
  const socket = confirmedSocket(users[0].id)
  registerAuthHandlers(
    io,
    socket as unknown as Parameters<typeof registerAuthHandlers>[1],
    room.writer,
  )
  const create = socket.on.mock.calls.find(
    args => args[0] === 'create_room',
  )![1]
  const leave = socket.on.mock.calls.find(args => args[0] === 'leave_room')![1]
  const reply = new Promise<RoomReply>(resolve =>
    create(
      {
        requestId: 'pending',
        username: '名字',
        clientId: 'host',
        roomName: '新房',
      },
      resolve,
    ),
  )
  leave('pending')
  expect(await reply).toMatchObject({ code: 'cancelled' })
  expect(socket.join).not.toHaveBeenCalled()
  expect(roomStore.findRoomByUserSocketId(socket.id)).toBe(room)
  expect(roomStore.activeRoomCount()).toBe(1)
})

it('建房提交失败不离开原场，故障期间观影继续，恢复后标记缺口', async () => {
  journal = await openJournal(':memory:')
  const { session, room, users, io } = setup()
  await session.create()
  const socket = confirmedSocket(users[0].id)
  registerAuthHandlers(
    io,
    socket as unknown as Parameters<typeof registerAuthHandlers>[1],
    room.writer,
  )
  const create = socket.on.mock.calls.find(
    args => args[0] === 'create_room',
  )![1]
  const reply = vi.fn()
  failNextWrite()
  await new Promise<void>(resolve =>
    create(
      {
        requestId: 'new',
        username: '名字',
        clientId: 'host',
        roomName: '新房',
      },
      (result: unknown) => {
        reply(result)
        resolve()
      },
    ),
  )
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'storage_unavailable' }),
  )
  expect(socket.join).not.toHaveBeenCalled()
  expect(roomStore.findRoomByUserSocketId(socket.id)).toBe(room)
  await journal.retry()
  failNextWrite()
  session.event('playError', users[1].clientId, 'started')
  await journal.history(filters)
  expect(dashboard(journal).writable).toBe(false)
  expect(roomStore.activeRoomCount()).toBe(1)
  await journal.retry()
  expect(dashboard(journal).writable).toBe(true)
  roomStore.deleteRoom(room.id)
  expect(
    await journal.history({
      ...filters,
      selected: session.id,
      problem: 'playError',
    }),
  ).toMatchObject({
    selected: { gap: 1, reason: 'empty' },
    rows: [{ sessionId: session.id }],
  })
})

it('关房意图失败时不关房，结果提交失败只补写原结果', async () => {
  journal = await openJournal(':memory:')
  const { session, io, request, room, socketsLeave } = setup()
  await session.create()
  const intent = journal.intent.bind(journal)
  vi.spyOn(journal, 'intent').mockImplementationOnce(r => {
    failNextWrite()
    return intent(r)
  })
  const req = request()
  await expect(closeRoom(io, journal, req)).rejects.toMatchObject({
    code: 'dispatch',
    message: '记录服务不可用',
  })
  expect(roomStore.getRoom(room.id)).toBe(room)
  await journal.retry()
  vi.spyOn(journal, 'intent').mockImplementationOnce(async r => {
    const value = await intent(r)
    failNextWrite()
    return value
  })
  expect(await closeRoom(io, journal, req)).toMatchObject({ result: 'pending' })
  expect(roomStore.getRoom(room.id)).toBeUndefined()
  expect(await closeRoom(io, journal, req)).toMatchObject({ result: 'pending' })
  await journal.retry()
  expect(await closeRoom(io, journal, req)).toMatchObject({ result: 'closed' })
  expect(socketsLeave).toHaveBeenCalledOnce()
})

it('同号新房不接受带原场次的普通邀请、免密邀请及重连', () => {
  const { session, room, io } = setup()
  const next = setup()
  const socket = confirmedSocket()
  registerAuthHandlers(
    io,
    socket as unknown as Parameters<typeof registerAuthHandlers>[1],
    room.writer,
  )
  const join = socket.on.mock.calls.find(args => args[0] === 'join_room')![1]
  const input = {
    username: '访客',
    clientId: 'guest',
    requestId: 'entry',
    roomId: room.id,
    instanceId: session.id,
  }
  const reply = vi.fn()
  for (const extra of [
    {},
    { token: 'old-token' },
    { session: { instanceId: session.id, resumeToken: 'old-session' } },
  ]) {
    join({ ...input, ...extra }, reply)
    expect(reply).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'session_ended' }),
    )
  }
  expect(socket.join).not.toHaveBeenCalled()
  join({ ...input, instanceId: next.session.id }, reply)
  expect(reply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      success: true,
      roomId: room.id,
      instanceId: next.session.id,
    }),
  )
  expect(socket.join).toHaveBeenCalledOnce()
})

it('空房保留五分钟，保留期不延长最后一次有人在场的时间', async () => {
  journal = await openJournal(':memory:')
  const { session, room } = setup()
  await session.create()
  for (const user of [...room.users]) {
    roomStore.removeMember(room, user.id)
    session.leave(user, 'leave')
  }
  const lastActive = Date.now()
  roomStore.scheduleCleanup(room.id)
  vi.advanceTimersByTime(299999)
  expect(itemAt(dashboard(journal).rooms, 0).stage).toBe('empty')
  vi.advanceTimersByTime(1)
  expect(dashboard(journal).rooms).toHaveLength(0)
  const page = await journal.history({ ...filters, selected: session.id })
  expect(page.selected).toMatchObject({
    reason: 'empty',
    lastActive,
    ended: lastActive + 300000,
  })
})

it.each([1, 2, 3])(
  '升级结构 %i 保留旧事件和分享，补写探测不会降级或伪造日志引用',
  version => {
    const file = tempFile()
    const old = new DatabaseSync(file)
    old.exec(`
    CREATE TABLE sessions(sessionId TEXT PRIMARY KEY,started INTEGER,lastActive INTEGER,ended INTEGER,reason TEXT,peak INTEGER,together INTEGER,gap INTEGER,discovered INTEGER);
    CREATE TABLE events(seq INTEGER PRIMARY KEY,sessionId TEXT,at INTEGER,member TEXT,kind TEXT,outcome TEXT,taskId TEXT,step TEXT);
    CREATE TABLE tasks(taskId TEXT PRIMARY KEY,sessionId TEXT,sender TEXT,receiver TEXT,started INTEGER,updated INTEGER,status TEXT,step TEXT,side TEXT,failure TEXT);
    CREATE TABLE operations(operation TEXT PRIMARY KEY,sessionId TEXT,at INTEGER,result TEXT);
    PRAGMA user_version=1;
  `)
    old
      .prepare("INSERT INTO sessions VALUES('old',1,2,?,'empty',3,NULL,0,NULL)")
      .run(Date.now())
    old.exec("INSERT INTO events VALUES(1,'old',2,'A','media',NULL,NULL,NULL)")
    old.exec(
      "INSERT INTO tasks VALUES('previous','old','A','B',1,2,'completed','confirming',NULL,NULL)",
    )
    if (version >= 2)
      old.exec(`
    ALTER TABLE events ADD COLUMN source TEXT;
    ALTER TABLE events ADD COLUMN phase TEXT;
    ALTER TABLE events ADD COLUMN result TEXT;
    ALTER TABLE events ADD COLUMN elapsed INTEGER;
    ALTER TABLE events ADD COLUMN error TEXT;
    UPDATE events SET source='youtube';
    PRAGMA user_version=2;
  `)
    if (version === 3)
      old.exec(`
      ALTER TABLE sessions ADD COLUMN roomLogRef TEXT;
      ALTER TABLE tasks ADD COLUMN transferLogRef TEXT;
      ALTER TABLE events ADD COLUMN departure TEXT;
      PRAGMA user_version=3;`)
    old.close()
    const run = database(file)
    run({ kind: 'start' })
    run({ kind: 'probe' })
    const page = run({
      kind: 'history',
      filters: { ...filters, selected: 'old' },
    })
    expect(page).toMatchObject({
      rows: [
        { sources: version >= 2 ? ['youtube'] : [], selections: 1, peak: 3 },
      ],
      selected: { roomLogRef: null, roomName: null, roomCode: null },
      events: [
        {
          kind: 'media',
          member: 'A',
          source: version >= 2 ? 'youtube' : null,
          departure: null,
        },
      ],
      tasks: [
        { taskId: 'previous', status: 'completed', transferLogRef: null },
      ],
    })
    run({ kind: 'stop' })
    const migrated = new DatabaseSync(file)
    expect(migrated.prepare('PRAGMA user_version').get()?.user_version).toBe(4)
    migrated.close()
  },
)

it('只读房主快照按倍速推算并在等待、过期及断线时冻结，不暴露本地文件名', () => {
  const {
    session,
    room,
    users: [host],
  } = setup()
  const file = {
    fileName: 'private-name.mkv',
    fileHash: 'secret-hash',
    fileSize: 888,
  }
  Object.assign(host, file)
  resetMedia(room, { kind: 'file', file })
  session.media(host, true)
  const play = (state: 'playing' | 'waiting' | 'paused') => {
    recordPlayback(room, {
      kind: 'heartbeat',
      afterSequence: room.media.playback!.sequence,
      rate: 1.5,
      timestamp: 10,
      state,
      revision: room.media.revision,
    })
    session.playback.hostUpdate()
  }
  play('playing')
  vi.advanceTimersByTime(2000)
  const first = session.live(false)
  expect(first.playback).toMatchObject({
    source: 'file',
    position: 13,
    rate: 1.5,
  })
  expect(first.playback?.duration).toBeUndefined()
  expect(JSON.stringify(first)).not.toMatch(/private-name|secret-hash/)
  expect(room.media.playback?.timestamp).toBe(10)
  expect(session.live(true).playback?.position).toBe(10)
  itemAt(room.users, 0).videoDuration = 12
  expect(session.live(false).playback?.position).toBe(12)
  vi.advanceTimersByTime(6100)
  session.tick(Date.now())
  expect(session.live(false)).toMatchObject({
    missing: true,
    playback: { position: 10 },
  })
  play('waiting')
  vi.advanceTimersByTime(2300)
  session.tick(Date.now())
  expect(session.live(false).playback?.position).toBe(10)
  play('playing')
  expect(session.events[session.events.length - 1]).toMatchObject({
    kind: 'buffering',
    outcome: 'recovered',
    elapsed: 2300,
  })
  play('paused')
  vi.advanceTimersByTime(3000)
  expect(session.live(false).playback?.position).toBe(10)
})

it('停服等待正在落库的建房完成，取消尚未公布的房间并写入确定的结束时间', async () => {
  journal = await openJournal(':memory:')
  const { io } = setup()
  const socket = confirmedSocket()
  const commit = journal.create.bind(journal)
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  vi.spyOn(journal, 'create').mockImplementationOnce(async change => {
    await commit(change)
    await gate
  })
  registerAuthHandlers(
    io,
    socket as unknown as Parameters<typeof registerAuthHandlers>[1],
    journal,
  )
  const create = socket.on.mock.calls.find(
    ([name]) => name === 'create_room',
  )![1]
  const ack = vi.fn()
  create(
    {
      roomName: 'pending',
      username: 'u',
      clientId: 'guest',
      requestId: 'create-1',
    },
    ack,
  )
  const shutdown = shutdownRooms(io, journal)
  await journal.history(filters)
  expect(ack).not.toHaveBeenCalled()
  release()
  await shutdown
  expect(ack).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'cancelled' }),
  )
  expect(socket.join).not.toHaveBeenCalled()
  const history = await journal.history(filters)
  expect(history.rows).toMatchObject([
    { reason: 'empty', ended: expect.any(Number) },
  ])
})

it('房主快照过期时，即使定时检查还未运行，也不能记录首次共同开播', () => {
  const {
    session,
    room,
    users: [host, guest],
  } = setup()
  resetMedia(room, {
    kind: 'file',
    file: { fileName: 'demo', fileHash: 'digest', fileSize: 1 },
  })
  const revision = room.media.revision
  for (const user of [host, guest])
    Object.assign(user, {
      matchedRevision: revision,
      playbackStatus: 'ready',
      followState: 'following',
    })
  const play = () => {
    recordPlayback(room, {
      kind: 'heartbeat',
      afterSequence: room.media.playback!.sequence,
      revision,
      state: 'playing',
      rate: 1,
      timestamp: 0,
    })
    session.playback.hostUpdate()
  }
  const report = (seq: number) =>
    session.report(guest, {
      seq,
      sessionId: session.id,
      revision,
      kind: 'player',
      playing: true,
      issue: null,
    })
  play()
  vi.advanceTimersByTime(8000)
  report(1)
  expect(session.summary.together).toBeNull()
  session.tick(Date.now())
  report(2)
  expect(itemAt(session.live(false).members, 0).stale).toBe(true)
  expect(session.summary.together).toBeNull()
  // Generic player diagnostics do not refresh the authoritative host clock.
  session.report(host, {
    seq: 1,
    sessionId: session.id,
    revision,
    kind: 'player',
    playing: true,
    issue: null,
  })
  session.tick(Date.now())
  const missing = () =>
    session.events.filter(e => e.kind === 'missing').map(e => e.outcome)
  expect(missing()).toEqual(['started'])
  play()
  expect(missing()).toEqual(['started', 'recovered'])
  report(3)
  report(4)
  expect(session.events.filter(e => e.kind === 'together')).toHaveLength(1)
})

it('关房、实时页、历史和日志统一用场次编号，重复操作不重复记账', async () => {
  journal = await openJournal(':memory:')
  const { io, session, request } = setup()
  await session.create()
  const req = request()
  const live = session.live(false)
  await closeRoom(io, journal, req)
  await closeRoom(io, journal, req)
  const page = await journal.history({ ...filters, selected: req.sessionId })
  const entries = vi
    .mocked(console.info)
    .mock.calls.map(([line]) => JSON.parse(line))
  expect(live.roomLogRef).toBeUndefined()
  expect(page.selected?.roomLogRef).toBeNull()
  expect(page.selected?.sessionId).toBe(live.sessionId)
  expect(entries).toMatchObject([
    {
      sessionId: live.sessionId,
      event: 'admin.room_closed',
      reason: 'support',
      members: 4,
      tasks: 0,
      recorded: true,
    },
  ])
  expect(JSON.stringify(entries)).not.toContain(req.operation)
})

it('历史按房号、房名、曾用昵称查同一场，姓名按事件保留，重名不合并', async () => {
  journal = await openJournal(':memory:')
  const {
    room,
    session,
    users: [host, guest],
  } = setup()
  host.username = '小林'
  guest.username = '小林'
  await session.create()
  session.confirmed(guest, 'joined', false)
  guest.username = '阿%云'
  session.renamed(guest, '小林')
  session.transfers.invite(
    { taskId: generateRecordId(), id: 'send' },
    host,
    guest,
    100,
  )
  session.transfers.step('send', 'connecting')
  session.transfers.finish(
    'send',
    {
      status: 'failed',
      failure: 'timeout',
      step: 'connecting',
      reason: '私密错误',
      checkpoint: 'description',
    },
    'receiver',
  )
  expect(session.live(false)).toMatchObject({
    tasks: [],
    recentTasks: [
      {
        senderName: '小林',
        receiverName: '阿%云',
        diagnosis: { checkpoint: 'description' },
      },
    ],
  })
  await session.end('empty')
  for (const query of [room.id, room.name, '小林', '%云']) {
    const page = await journal.history({
      ...filters,
      query,
      selected: session.id,
    })
    expect(page.rows).toHaveLength(1)
    expect(page.tasks[0]).toMatchObject({
      senderName: '小林',
      receiverName: '阿%云',
      diagnosis: { checkpoint: 'description' },
    })
    expect(page.events.slice(0, 3)).toMatchObject([
      { member: 'A', memberName: '小林' },
      { member: 'B', memberName: '小林' },
      { kind: 'renamed', memberName: '阿%云', previousName: '小林' },
    ])
    expect(page.tasks[0]?.diagnosis?.failureReason).toBe('私密错误')
  }
  expect(
    (await journal.history({ ...filters, query: '%不存在' })).rows,
  ).toHaveLength(0)
})

it('同一连接并发两笔分享，里程碑只认本人首次反馈，最近结果独立于活动任务和关房影响', () => {
  const {
    session,
    room,
    users: [host, guest, other],
  } = setup()
  const input = receiveDiagnostic(host.id)
  const base = {
    kind: 'send' as const,
    sessionId: session.id,
    revision: room.media.revision,
    transferId: 'one',
    mark: 'selectedAt' as const,
    seq: 1,
  }
  const original = session.live(false).impact
  for (const [id, receiver] of [
    ['one', guest],
    ['two', other],
  ] as const) {
    session.transfers.invite(
      { taskId: generateRecordId(), id },
      host,
      receiver,
      100,
    )
    session.transfers.step(id, 'connecting')
  }
  session.report(guest, base)
  expect(session.live(false).tasks[0]?.diagnosis?.selectedAt).toBeUndefined()
  const selected = Date.now()
  input(base)
  vi.advanceTimersByTime(10)
  input({ ...base, seq: 2 })
  input({ ...base, seq: 3, mark: 'readyAt' })
  input({ ...base, seq: 4, transferId: 'two', mark: 'selectedAt' })
  expect(session.live(false).tasks.map(t => t.diagnosis?.selectedAt)).toEqual([
    selected,
    selected + 10,
  ])
  session.report(guest, {
    ...base,
    kind: 'receive',
    bytes: 40,
    step: 'transferring',
    stalled: true,
    checkpoint: 'write',
    noWriteMs: 16000,
  })
  expect(session.live(false).tasks[0]).toMatchObject({
    percent: 40,
    diagnosis: { checkpoint: 'write', stalledSince: Date.now() - 16000 },
  })
  session.transfers.finish('one', { status: 'cancelled' })
  session.transfers.finish('two', { status: 'completed' })
  input({ ...base, seq: 5, mark: 'acknowledgedAt' })
  const current = session.live(false)
  expect(current.impact).toBe(original)
  expect(current.recentTasks?.[1]?.diagnosis?.acknowledgedAt).toBeUndefined()
  for (let index = 0; index < 6; index++) {
    session.transfers.invite(
      { taskId: generateRecordId(), id: 'new' },
      host,
      other,
      100,
    )
    session.transfers.finish('new', { status: 'rejected' })
  }
  expect(session.live(false).recentTasks).toHaveLength(5)
})

it.each(['到期前一毫秒', '到期时新反馈先到', '到期时先检查'])(
  '成员缓冲，%s时只累计可确认的等待',
  order => {
    const expired = order !== '到期前一毫秒'
    const {
      room,
      session,
      users: [host, guest],
    } = setup()
    resetMedia(room, {
      kind: 'file',
      file: { fileName: 'x.mp4', fileSize: 100, fileHash: 'h' },
    })
    const revision = room.media.revision
    for (const user of [host, guest])
      Object.assign(user, {
        matchedRevision: revision,
        playbackStatus: 'ready',
        followState: 'following',
      })
    const beat = () => {
      recordPlayback(room, {
        kind: 'heartbeat',
        afterSequence: room.media.playback!.sequence,
        timestamp: 0,
        rate: 1,
        revision,
        state: 'playing',
      })
      session.playback.hostUpdate()
    }
    beat()
    const report = { kind: 'player' as const, sessionId: session.id, revision }
    session.report(guest, {
      ...report,
      seq: 1,
      issue: 'buffering',
      playing: false,
    })
    for (let i = 0; i < 17; i++) {
      vi.advanceTimersByTime(5000)
      beat()
    }
    vi.advanceTimersByTime(expired ? 5000 : 4999)
    const beforeRead = session.events.length
    const board = session.live(false)
    expect(board.missing).toBe(expired)
    expect(board.attention).toBe(!expired)
    expect(board.members[1]?.stale).toBe(expired)
    expect(board.members[1]?.issue).toBe(expired ? undefined : 'buffering')
    expect(session.events).toHaveLength(beforeRead)
    if (order === '到期时先检查') session.tick(Date.now())
    session.report(guest, { ...report, seq: 2, issue: null, playing: true })
    session.tick(Date.now())
    expect(session.live(false).members[1]).toMatchObject({
      stale: false,
      playing: true,
      buffers: { count: 1, ms: expired ? 0 : 89999 },
    })
    expect(
      session.events
        .filter(
          e => e.member === 'B' && ['buffering', 'missing'].includes(e.kind),
        )
        .map(e => [e.kind, e.outcome]),
    ).toEqual(
      expired
        ? [
            ['buffering', 'started'],
            ['buffering', 'unknown'],
            ['missing', 'started'],
            ['missing', 'recovered'],
          ]
        : [
            ['buffering', 'started'],
            ['buffering', 'recovered'],
          ],
    )
  },
)

it.each(['取消', '关房'])(
  '传输缺报满三十秒后%s，终态和缺报分开记，不补记成功恢复',
  async action => {
    const {
      room,
      session,
      users: [host, guest],
    } = setup()
    const transferId = 'interrupted'
    session.transfers.invite(
      { taskId: generateRecordId(), id: transferId },
      host,
      guest,
      100,
    )
    session.transfers.step(transferId, 'connecting')
    session.report(guest, {
      kind: 'receive',
      transferId,
      revision: room.media.revision,
      sessionId: session.id,
      seq: 1,
      step: 'transferring',
      bytes: 52,
      stalled: false,
    })
    vi.advanceTimersByTime(30000)
    if (action === '取消') {
      const record = session.transfers.finish(transferId, {
        status: 'cancelled',
      })
      expect(record).toMatchObject({
        status: 'cancelled',
        diagnosis: { percent: 52 },
      })
    } else await session.end('admin')
    expect(
      session.events.filter(e => e.kind === 'missing').map(e => e.outcome),
    ).toEqual(['started', 'unknown'])
  },
)

it('未开播的选片失败排到最前，五分钟后恢复按开房时间排序', () => {
  const { session } = setup()
  const attempt = session.sources.start('youtube', 'identify')
  attempt.sent()
  attempt.failed(Error('offline'))
  for (const id of ['BRAVO', 'CHARL']) {
    vi.advanceTimersByTime(1)
    screening(roomStore.createRoom(buildMockRoom({ id })))
  }
  const order = () =>
    dashboard({ writable: true } as Journal).rooms.map(r => r.code)
  vi.advanceTimersByTime(299997)
  expect(order()).toEqual(['ABCDE', 'CHARL', 'BRAVO'])
  vi.advanceTimersByTime(1)
  expect(order()).toEqual(['CHARL', 'BRAVO', 'ABCDE'])
  expect(session.live(false).attempt).toBeUndefined()
  expect(session.events.filter(e => e.kind === 'sourceFailed')).toHaveLength(1)
})

it('房主等待后暂停不会计作已恢复，房主自报漂移和暂停期成员漂移不能制造故障', () => {
  const {
    users: [host, guest],
    room,
    session,
  } = setup()
  resetMedia(room, {
    kind: 'file',
    file: { fileName: 'a.mp4', fileSize: 10, fileHash: 'a' },
  })
  const { revision } = room.media
  for (const user of [host, guest])
    Object.assign(user, {
      matchedRevision: revision,
      playbackStatus: 'ready',
      followState: 'following',
    })
  const play = (state: 'playing' | 'waiting' | 'paused') => {
    const previous = room.media.playback!
    recordPlayback(room, {
      kind: 'heartbeat',
      afterSequence: previous.sequence,
      timestamp: 0,
      state,
      revision,
      rate: 1,
    })
    session.playback.hostUpdate(previous)
  }
  const drift = {
    kind: 'player',
    seq: 1,
    sessionId: session.id,
    revision,
    playing: true,
    issue: 'drift',
  } as const
  play('playing')
  session.report(host, drift)
  play('waiting')
  vi.advanceTimersByTime(2100)
  session.tick(Date.now())
  expect(session.live(false).members[0]?.issue).toBe('buffering')
  play('paused')
  session.report(guest, drift)
  expect(session.live(false)).toMatchObject({
    attention: false,
    stage: 'paused',
  })
  expect(session.live(false).members[0]?.buffers).toEqual({ count: 1, ms: 0 })
  expect(session.events.map(e => [e.kind, e.outcome])).toEqual([
    ['buffering', 'started'],
    ['buffering', 'unknown'],
  ])
  play('playing')
  session.report(guest, { ...drift, seq: 2 })
  expect(session.live(false).members[1]?.issue).toBe('drift')
})

it('接收方选保存位置可以取消后重试，排队和连接前的进度不能伪造写入、停滞或完成', () => {
  const {
    users: [host, guest],
    room,
    session,
  } = setup()
  const transferId = 'save-picker'
  session.transfers.invite(
    { taskId: generateRecordId(), id: transferId },
    host,
    guest,
    100,
  )
  const base = {
    kind: 'receive',
    sessionId: session.id,
    revision: room.media.revision,
    transferId,
    stalled: false,
    bytes: 0,
  } as const
  const input = receiveDiagnostic(guest.id)
  const task = () => session.live(false).tasks[0]!
  input({ ...base, seq: 1, step: 'preparing' })
  expect(task().status).toBe('preparing')
  const progress = {
    ...base,
    bytes: 100,
    step: 'confirming',
    committed: true,
    arrived: true,
  } as const
  input({ ...progress, seq: 2 })
  input({ ...base, seq: 3, step: 'transferring', stalled: true })
  expect(task().status).toBe('preparing')
  input({ ...base, seq: 4, step: 'invited' })
  expect(task().status).toBe('invited')
  session.transfers.step(transferId, 'queued')
  input({ ...progress, seq: 5 })
  expect(task()).toMatchObject({ status: 'queued', stalled: false })
  expect(task().percent).toBeUndefined()
  expect(task().diagnosis).not.toHaveProperty('writtenAt')
  expect(task().diagnosis).not.toHaveProperty('committedAt')
  session.transfers.step(transferId, 'connecting')
  input({ ...progress, seq: 6 })
  expect(task()).toMatchObject({
    status: 'confirming',
    percent: 99,
    diagnosis: { writtenAt: Date.now(), committedAt: Date.now() },
  })
})

it('分享停滞期间结场只记恢复未知，迟到的状态和重复结场不能续写历史', async () => {
  const {
    users: [host, guest],
    room,
    session,
  } = setup()
  const transferId = 'closing'
  session.transfers.invite(
    { taskId: generateRecordId(), id: transferId },
    host,
    guest,
    100,
  )
  session.transfers.step(transferId, 'connecting')
  const progress = {
    kind: 'receive',
    seq: 1,
    sessionId: session.id,
    revision: room.media.revision,
    transferId,
    step: 'transferring',
    bytes: 5,
    stalled: true,
  } as const
  session.report(guest, progress)
  const write = vi.spyOn(room.writer, 'save')
  session.beginClose()
  await session.end('admin')
  expect(session.events.slice(-3).map(e => [e.kind, e.outcome])).toEqual([
    ['stalled', 'started'],
    ['stalled', 'unknown'],
    ['admin', null],
  ])
  expect(write).toHaveBeenCalledTimes(1)
  const events = structuredClone(session.events)
  vi.advanceTimersByTime(90000)
  session.tick(Date.now())
  session.report(guest, { ...progress, seq: 2, stalled: false })
  session.event('matched', guest.clientId)
  await session.end('empty')
  expect(session.summary.reason).toBe('admin')
  expect(session.events).toEqual(events)
  expect(write).toHaveBeenCalledTimes(1)
})

function activeDownload() {
  const {
    room,
    users: [host, guest],
    session,
  } = setup()
  const transfer = { id: 'film', taskId: generateRecordId(), waiting: false }
  session.transfers.invite(transfer, host, guest, 100)
  session.transfers.step(transfer.id, 'connecting')
  const report = {
    kind: 'receive',
    sessionId: session.id,
    revision: room.media.revision,
    transferId: transfer.id,
    step: 'transferring',
    bytes: 40,
    stalled: false,
    seq: 1,
  } as const
  const task = () => session.live(false).tasks[0]!
  return { session, host, guest, transfer, report, task }
}

it.each([
  ['字节倒退', { bytes: 39 }],
  ['超出文件大小', { bytes: 101 }],
  ['非整数进度', { bytes: 44.5 }],
  ['复用量超过进度', { bytes: 50, reused: 51 }],
  ['复用量为负', { bytes: 50, reused: -1 }],
  ['复用量为小数', { bytes: 50, reused: 0.5 }],
  ['建连阶段携带进度', { step: 'connecting' }],
] as const)('收到%s的异常反馈不续期、不改速度或已有诊断', (_, invalid) => {
  const { guest, report, task } = activeDownload()
  const input = receiveDiagnostic(guest.id)
  input(report)
  const baseline = task()
  expect(baseline.percent).toBe(40)
  vi.advanceTimersByTime(29_999)
  input({
    ...report,
    ...invalid,
    seq: 2,
    stalled: true,
    checkpoint: 'write',
    noWriteMs: 16000,
  })
  expect(task()).toEqual(baseline)
  vi.advanceTimersByTime(1)
  expect(task()).toMatchObject({ stale: true, stalled: false, percent: 40 })
  expect(task().speed).toBeUndefined()
})

it.each([
  [14_999, false],
  [15_000, true],
  [86_400_000, true],
  [86_400_001, false],
] as const)(
  '接收端报告停滞 %i 毫秒，只有可信时长才回推起点，恢复后清除等待步骤',
  (noWriteMs, trusted) => {
    const { guest, report, task, session } = activeDownload()
    session.report(guest, {
      ...report,
      stalled: true,
      checkpoint: 'write',
      noWriteMs,
    })
    expect(task()).toMatchObject({
      stalled: true,
      diagnosis: { checkpoint: 'write' },
    })
    expect(task().diagnosis?.stalledSince).toBe(
      trusted ? Date.now() - noWriteMs : undefined,
    )
    vi.advanceTimersByTime(1000)
    session.report(guest, { ...report, seq: 2, bytes: 60 })
    expect(task()).toMatchObject({ stalled: false, percent: 60, speed: 20 })
    expect(task().diagnosis).not.toHaveProperty('stalledSince')
    expect(task().diagnosis).not.toHaveProperty('checkpoint')
    expect(
      session.events.filter(e => e.kind === 'stalled').map(e => e.outcome),
    ).toEqual(['started', 'recovered'])
  },
)

it('双方断线和重新绑定期间拒收旧连接诊断，恢复后只采信双方新连接', () => {
  const { host, guest, transfer, report, task, session } = activeDownload()
  const send = { ...report, kind: 'send', mark: 'submittedAt' } as const
  const feedback = (sender: User, receiver: User) => {
    session.report(sender, send)
    session.report(receiver, report)
  }
  const before = task()
  transfer.waiting = true
  feedback(host, guest)
  expect(task()).toEqual(before)
  const sender = { ...host, id: 'new-host' }
  const receiver = { ...guest, id: 'new-guest' }
  session.transfers.rebind(transfer.id, sender.id, 'senderId')
  session.transfers.rebind(transfer.id, receiver.id, 'receiverId')
  transfer.waiting = false
  feedback(host, guest)
  expect(task()).toEqual(before)
  vi.advanceTimersByTime(2000)
  feedback(sender, receiver)
  expect(task()).toMatchObject({
    percent: 40,
    diagnosis: { submittedAt: Date.now(), writtenAt: Date.now() },
  })
})

it('最后一片写入前不能记录保存成功，满额后只接受首个提交时间，房间确认才记百分百', () => {
  const { session, guest, report, task } = activeDownload()
  const submit = (bytes: number, seq: number) =>
    session.report(guest, {
      ...report,
      seq,
      bytes,
      step: 'confirming',
      committed: true,
    })
  submit(99, 1)
  expect(task().diagnosis?.committedAt).toBeUndefined()
  vi.advanceTimersByTime(100)
  const at = Date.now()
  submit(100, 2)
  vi.advanceTimersByTime(100)
  submit(100, 3)
  expect(task()).toMatchObject({ percent: 99, diagnosis: { committedAt: at } })
  session.transfers.finish(report.transferId, { status: 'completed' })
  submit(100, 4)
  expect(session.live(false).recentTasks?.[0]).toMatchObject({
    status: 'completed',
    diagnosis: { percent: 100, committedAt: at },
  })
})

it('原库重开保留设置，写入故障不改变生效值，恢复后不补写失败设置', async () => {
  const file = tempFile()
  journal = await openJournal(file)
  const original = journal.configuration
  const values = {
    ...original.values,
    hostRecoverySeconds: 23,
    banNameMinutes: 0,
  }
  await journal.configure({ revision: 0, values })
  await journal.close()
  journal = await openJournal(file)
  expect(journal.configuration).toEqual({ revision: 1, values })
  const session = screening(buildMockRoom())
  await journal.create({ session: session.summary })
  await expect(journal.create({ session: session.summary })).rejects.toThrow()
  await expect(
    journal.configure({ ...original, revision: 1 }),
  ).rejects.toThrow()
  await journal.retry()
  expect(journal.settings).toEqual(values)
  await journal.close()
  journal = await openJournal(file)
  expect(journal.configuration).toEqual({ revision: 1, values })
  expect(await journal.configure({ ...original, revision: 1 })).toEqual({
    ...original,
    revision: 2,
  })
})
