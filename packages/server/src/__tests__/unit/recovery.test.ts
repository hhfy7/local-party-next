import { defaultSettings } from '@local-party/shared/admin'
import {
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import {
  capture,
  checkpointRooms,
  restoreRoom,
  saveRoom,
} from '../../state/recovery'
import { resetMedia } from '../../state/media'
import { screening } from '../../sessions/screening'
import { restoreRooms } from '../../state/roomLifecycle'
import { authorizeJoin } from '../../state/roomAdmission'
import { hostTransferTimers, roomStore } from '../../state/roomStore'
import { database } from '../../storage/database'
import { openJournal } from '../../storage/journal'
import { clearRooms } from '../utils/clearRooms'
import {
  buildMockRoom,
  buildMockUser,
  createMockServer,
} from '../utils/testUtils'

const files: string[] = []
afterEach(() => {
  clearRooms()
  for (const dir of files.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

it('遍历房间时保留数字房号的顺序，删除旧房和新建房间不改变已有快照', () => {
  for (const id of ['ABCDE', '98765', '12345', '01234']) {
    roomStore.createRoom(buildMockRoom({ id }))
  }
  const snapshot = roomStore.getAllRooms()
  expect(roomStore.deleteRoom('12345')).toBe(true)
  expect(roomStore.deleteRoom('12345')).toBe(false)
  roomStore.createRoom(buildMockRoom({ id: 'NEXT1' }))
  expect(snapshot.map(room => room.id)).toEqual([
    '12345',
    '98765',
    'ABCDE',
    '01234',
  ])
  expect(roomStore.getAllRooms().map(room => room.id)).toEqual([
    '98765',
    'ABCDE',
    '01234',
    'NEXT1',
  ])
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'lp-checkpoint-'))
  files.push(dir)
  const file = join(dir, 'test.sqlite')
  const run = database(file)
  run({ kind: 'start' })
  const room = buildMockRoom({
    password: '4321',
    hostId: 'socket',
    hostMemberId: 'host',
  })
  const saved = capture(room)
  const { summary } = screening(room)
  run({ kind: 'create', change: { session: summary } })
  run({ kind: 'checkpoint', rooms: [saved] })
  return { file, run, saved, summary }
}

it.each(['missing', 'wrong', 'truncated'])(
  '有效快照的密钥 %s 时启动失败，放回原密钥后仍可恢复',
  async failure => {
    const { file, run } = fixture()
    run({ kind: 'stop' })
    const key = file + '.room-key'
    renameSync(key, key + '.original')
    if (failure === 'wrong') writeFileSync(key, Buffer.alloc(32))
    if (failure === 'truncated') writeFileSync(key, Buffer.alloc(12))
    const start = async () => {
      const journal = await openJournal(file)
      await journal.close()
    }
    await expect(start()).rejects.toMatchObject({ code: 'room_snapshot' })
    if (failure === 'missing') expect(existsSync(key)).toBe(false)
    renameSync(key + '.original', key)
    const retry = await openJournal(file)
    try {
      expect(retry.restored).toHaveLength(1)
    } finally {
      await retry.close()
    }
  },
)

it('索引期限被延长也不能恢复已到期的快照，启动失败回滚其他场次的清理', () => {
  const { file, run, saved, summary } = fixture()
  const other = { ...summary, sessionId: 'other', roomCode: 'OTHER' }
  run({ kind: 'create', change: { session: other } })
  run({
    kind: 'checkpoint',
    rooms: [{ ...saved, instanceId: other.sessionId, id: other.roomCode }],
  })
  run({ kind: 'stop' })
  vi.advanceTimersByTime(saved.expires - Date.now())
  const db = new DatabaseSync(file)
  try {
    db.prepare('UPDATE room_snapshots SET expires=? WHERE sessionId=?').run(
      saved.expires + 60_000,
      saved.instanceId,
    )
  } finally {
    db.close()
  }
  const restart = database(file)
  try {
    expect(() => restart({ kind: 'start' })).toThrow('Invalid room snapshot')
  } finally {
    restart({ kind: 'stop' })
  }
  const check = new DatabaseSync(file, { readOnly: true })
  try {
    expect(check.prepare('SELECT sessionId FROM room_snapshots').all()).toEqual(
      expect.arrayContaining([
        { sessionId: saved.instanceId },
        { sessionId: other.sessionId },
      ]),
    )
  } finally {
    check.close()
  }
})

it('恢复后首个事件保留快照之后已提交的场次统计', async () => {
  const { file, run, summary, saved } = fixture()
  const stats = { peak: 3, together: Date.now(), gap: 1 }
  run({ kind: 'save', changes: [{ session: { ...summary, ...stats } }] })
  run({ kind: 'stop' })
  const journal = await openJournal(file)
  try {
    restoreRooms(
      createMockServer() as unknown as Parameters<typeof restoreRooms>[0],
      journal,
    )
    const room = roomStore.getRoom(saved.id)!
    screening(room).event('returned', 'host')
    roomStore.deleteRoom(room.id)
    const history = await journal.history({
      selected: summary.sessionId,
      from: 0,
      to: Number.MAX_SAFE_INTEGER,
      offset: 0,
    })
    expect(history.selected).toMatchObject(stats)
  } finally {
    await journal.close()
  }
})

it.each(['立即重启', '保存新快照后重启'])(
  '数据库暂停时跳过旧快照，恢复后%s只读取最后成功保存的状态',
  async mode => {
    const { file, run, saved, summary } = fixture()
    run({ kind: 'stop' })
    const journal = await openJournal(file)
    try {
      // 同场重复创建触发真实的 SQLite 约束错误。
      await expect(journal.create({ session: summary })).rejects.toThrow()
      expect(journal.writable).toBe(false)
      await expect(
        journal.checkpoint([{ ...saved, name: '暂停期间' }]),
      ).resolves.toBe(false)
      await journal.retry()
      if (mode === '保存新快照后重启')
        await expect(
          journal.checkpoint([{ ...saved, name: '恢复之后' }]),
        ).resolves.toBe(true)
    } finally {
      await journal.close()
    }
    const next = database(file)
    try {
      expect(next({ kind: 'start' })).toMatchObject([
        {
          snapshot: {
            instanceId: saved.instanceId,
            name: mode === '立即重启' ? saved.name : '恢复之后',
          },
        },
      ])
    } finally {
      next({ kind: 'stop' })
    }
  },
)

it('关房中的快照和被同号新房替换的快照不得稍后提交', async () => {
  const room = roomStore.createRoom(buildMockRoom())
  const checkpoint = vi.spyOn(room.writer, 'checkpoint')
  screening(room).beginClose()
  expect(await saveRoom(room)).toBe(false)
  expect(await checkpointRooms(room.writer)).toBe(true)
  const next = roomStore.createRoom(
    buildMockRoom({ writer: room.writer, instanceId: 'next' }),
  )
  const displaced = buildMockRoom({ id: next.id, writer: room.writer })
  expect(await saveRoom(displaced)).toBe(false)
  expect(checkpoint).not.toHaveBeenCalled()
  expect(await saveRoom(next)).toBe(true)
  expect(checkpoint).toHaveBeenCalledWith([
    expect.objectContaining({ instanceId: next.instanceId }),
  ])
})

it('空房保存失败会重试，成功后定时检查不重复写入', async () => {
  const journal = await openJournal(':memory:')
  const room = roomStore.createRoom(buildMockRoom({ writer: journal }))
  try {
    await screening(room).create()
    roomStore.scheduleCleanup(room.id)
    const writes = vi.spyOn(journal, 'checkpoint').mockResolvedValueOnce(false)
    expect(await checkpointRooms(journal)).toBe(false)
    expect(await checkpointRooms(journal)).toBe(true)
    expect(await checkpointRooms(journal)).toBe(true)
    expect(writes).toHaveBeenCalledTimes(2)
    roomStore.cancelCleanup(room.id)
    roomStore.addMember(room, buildMockUser())
    await checkpointRooms(journal)
    await checkpointRooms(journal)
    expect(writes).toHaveBeenCalledTimes(4)
  } finally {
    roomStore.deleteRoom(room.id)
    await journal.close()
  }
})

it('暂停和候场刷新有效期，空房到期时间不随保存推迟', () => {
  const room = roomStore.createRoom(buildMockRoom())
  const first = capture(room)
  vi.advanceTimersByTime(300000)
  expect(capture(room).expires).toBe(first.expires + 300000)
  roomStore.scheduleCleanup(room.id)
  const expires = capture(room).expires
  vi.advanceTimersByTime(299999)
  expect(capture(room).expires).toBe(expires)
  vi.advanceTimersByTime(1)
  expect(roomStore.getRoom(room.id)).toBeUndefined()
})

it('同场覆盖写入，启动清理过期场次且保留历史', () => {
  const { file, run, saved } = fixture()
  run({ kind: 'checkpoint', rooms: [{ ...saved, name: 'new' }] })
  run({ kind: 'stop' })
  const next = database(file)
  expect(next({ kind: 'start' })).toMatchObject([
    { snapshot: { name: 'new', password: '4321' } },
  ])
  next({ kind: 'stop' })
  vi.advanceTimersByTime(300000)
  // An expired snapshot must not require an obsolete key on startup.
  renameSync(file + '.room-key', file + '.old-key')
  const expired = database(file)
  expect(expired({ kind: 'start' })).toEqual([])
  expired({ kind: 'stop' })
  const db = new DatabaseSync(file, { readOnly: true })
  expect(db.prepare('SELECT reason FROM sessions').all()).toMatchObject([
    { reason: 'interrupted' },
  ])
  expect(db.prepare('SELECT * FROM room_snapshots').all()).toHaveLength(0)
  db.close()
})

it('关房结果写入中断时整批回滚，保留快照和待确认操作，原连接可继续写入', () => {
  const { run, file, summary } = fixture()
  run({ kind: 'stop' })
  // 只让最后一步失败，前面已执行的结场和快照删除必须一起回滚。
  const db = new DatabaseSync(file)
  db.exec(`CREATE TRIGGER fail_close BEFORE UPDATE ON operations
    WHEN NEW.result='closed' BEGIN SELECT RAISE(ABORT, 'write interrupted'); END`)
  db.close()
  const write = database(file)
  write({ kind: 'start' })
  try {
    const operation = {
      sessionId: summary.sessionId,
      operation: 'f'.repeat(32),
      reason: 'support',
      people: 1,
      tasks: 0,
      at: Date.now(),
      result: 'pending',
    } as const
    write({ kind: 'intent', record: operation })
    const end = () =>
      write({
        kind: 'save',
        changes: [
          {
            session: { ...summary, ended: Date.now(), reason: 'admin' },
            operation: { ...operation, result: 'closed' },
          },
        ],
      })
    expect(end).toThrow('write interrupted')
    expect(
      write({ kind: 'lookup', operation: operation.operation }),
    ).toMatchObject({ result: 'pending' })
    // 同一连接可继续写入。结场若未回滚，这次保存会被当作迟到消息跳过。
    write({ kind: 'save', changes: [{ session: { ...summary, peak: 3 } }] })
  } finally {
    write({ kind: 'stop' })
  }
  const check = new DatabaseSync(file, { readOnly: true })
  try {
    expect(
      check.prepare('SELECT peak,reason FROM sessions').get(),
    ).toMatchObject({ peak: 3, reason: null })
    expect(
      check.prepare('SELECT sessionId FROM room_snapshots').get(),
    ).toMatchObject({ sessionId: summary.sessionId })
  } finally {
    check.close()
  }
})

it('备份保留历史和设置，排除快照，原库仍能恢复房间', () => {
  const { file, run, saved } = fixture()
  run({
    kind: 'configure',
    snapshot: { revision: 0, values: { ...defaultSettings, inviteMinutes: 8 } },
  })
  run({ kind: 'stop' })
  const backup = file + '.backup'
  execFileSync(process.execPath, [
    join(__dirname, '../../../../../scripts/backup-admin.mts'),
    file,
    backup,
  ])
  const exported = new DatabaseSync(backup, { readOnly: true })
  try {
    const row = exported.prepare('SELECT payload FROM system_settings').get()
    expect(JSON.parse(String(row?.payload))).toEqual({
      ...defaultSettings,
      inviteMinutes: 8,
    })
    expect(exported.prepare('SELECT sessionId FROM sessions').all()).toEqual([
      { sessionId: saved.instanceId },
    ])
    expect(
      exported
        .prepare("SELECT name FROM sqlite_master WHERE name = 'room_snapshots'")
        .get(),
    ).toBeUndefined()
  } finally {
    exported.close()
  }
  const original = database(file)
  try {
    expect(original({ kind: 'start' })).toMatchObject([
      { snapshot: { instanceId: saved.instanceId, password: saved.password } },
    ])
  } finally {
    original({ kind: 'stop' })
  }
})

it.each([0, 45_000])(
  '重启时房主保护还剩 %i 毫秒，保护和空房均沿用原期限',
  async remaining => {
    const journal = await openJournal(':memory:')
    const room = buildMockRoom({ hostMemberId: 'owner' })
    const now = Date.now()
    const snapshot = {
      ...capture(room),
      hostUntil: now + remaining,
      expires: now + 90_000,
    }
    journal.restored.push({ snapshot, summary: screening(room).summary })
    try {
      restoreRooms(
        createMockServer() as unknown as Parameters<typeof restoreRooms>[0],
        journal,
      )
      if (remaining) {
        vi.advanceTimersByTime(remaining - 1)
        expect(hostTransferTimers.has(room.id)).toBe(true)
        vi.advanceTimersByTime(1)
      }
      expect(hostTransferTimers.has(room.id)).toBe(false)
      vi.advanceTimersByTime(90_000 - remaining - 1)
      expect(roomStore.getRoom(room.id)).toBeDefined()
      vi.advanceTimersByTime(1)
      expect(roomStore.getRoom(room.id)).toBeUndefined()
    } finally {
      roomStore.deleteRoom(room.id)
      await journal.close()
    }
  },
)

it('关房立即删除，迟到的快照不能重新创建已关闭场次', () => {
  const { file, run, saved, summary } = fixture()
  run({
    kind: 'save',
    changes: [{ session: { ...summary, reason: 'admin', ended: Date.now() } }],
  })
  run({ kind: 'checkpoint', rooms: [saved] })
  run({ kind: 'stop' })
  const db = new DatabaseSync(file, { readOnly: true })
  expect(db.prepare('SELECT * FROM room_snapshots').all()).toHaveLength(0)
  db.close()
})

it('未知的关房结果禁止重启后恢复', () => {
  const { file, run, saved } = fixture()
  run({
    kind: 'intent',
    record: {
      sessionId: saved.instanceId,
      reason: 'support',
      at: Date.now(),
      people: 1,
      tasks: 0,
      operation: 'pending',
      result: 'pending',
    },
  })
  run({ kind: 'stop' })
  const next = database(file)
  expect(next({ kind: 'start' })).toEqual([])
  next({ kind: 'stop' })
})

it('首次入房尚未确认就重启，未决凭据只能恢复空席，不能替换已在线的成员', () => {
  const clientId = 'guest'
  const credential = { token: 'pending', requestId: 'first' }
  const room = buildMockRoom({
    password: '1234',
    resumeTokens: new Map([[clientId, credential]]),
    pendingCredentials: new Map([[clientId, undefined]]),
  })
  const restored = restoreRoom(
    { snapshot: capture(room), summary: screening(room).summary },
    room.writer,
  )
  const join = (previousRequestId: string) =>
    authorizeJoin(
      restored,
      {
        clientId,
        username: '访客',
        roomId: room.id,
        requestId: 'retry',
        previousRequestId,
        session: { instanceId: room.instanceId, resumeToken: credential.token },
      },
      '',
      Date.now(),
    )
  expect(join('other')).toMatchObject({ code: 'identity_conflict' })
  expect(join('first')).toBeUndefined()
  roomStore.addMember(restored, buildMockUser({ clientId }))
  expect(join('first')).toMatchObject({ code: 'identity_conflict' })
  expect(room.resumeTokens.get(clientId)).toEqual(credential)
})

it('服务重启后已播完的影片保留片尾和结束状态，推进播放序号', () => {
  const room = buildMockRoom({ hostId: 'host', hostMemberId: 'client' })
  resetMedia(room, {
    kind: 'file',
    file: { fileName: 'film.mp4', fileSize: 8, fileHash: 'a'.repeat(64) },
  })
  const { revision } = room.media
  room.media.playback = {
    ...room.media.playback!,
    sequence: 4,
    kind: 'ended',
    state: 'ended',
    timestamp: 1800,
  }
  const snapshot = capture(room)
  vi.advanceTimersByTime(10_000)
  const restored = restoreRoom(
    { snapshot, summary: screening(room).summary },
    room.writer,
  )
  expect(restored.media.playback).toMatchObject({
    revision,
    sequence: 5,
    kind: 'restore',
    state: 'ended',
    timestamp: 1800,
  })
})

it('恢复仅重建身份与暂停位置，禁入和密码仍有效，不把离线成员标为在线', () => {
  const room = buildMockRoom({
    password: '1234',
    hostId: 'old',
    hostMemberId: 'host',
    bannedClients: new Set(['removed']),
    resumeTokens: new Map([['host', { token: 'pending', requestId: 'new' }]]),
    pendingCredentials: new Map([
      ['host', { token: 'known', requestId: 'old' }],
    ]),
    media: {
      revision: 1,
      subtitle: null,
      source: {
        kind: 'online',
        player: 'native',
        provider: { id: 'bilibili', name: 'bili' },
        videoId: 'video',
        title: 'test',
        part: { id: 'p1', label: '1', durationSeconds: 1800 },
        stream: { url: 'signed-url', version: 3 },
      },
      playback: {
        revision: 1,
        sequence: 4,
        kind: 'play',
        state: 'playing',
        rate: 1.25,
        timestamp: 100,
        sampledAt: Date.now(),
        lastSeek: null,
      },
    },
    playbackAt: performance.now(),
    stream: { cid: 42, attempts: [], resolve: async () => '' },
  })
  vi.advanceTimersByTime(4000)
  const saved = capture(room)
  expect(JSON.stringify(saved)).not.toContain('signed-url')
  vi.advanceTimersByTime(10000)
  const summary = screening(room).summary
  expect(saved).not.toHaveProperty('summary')
  const restored = restoreRoom({ snapshot: saved, summary }, room.writer)
  expect(restored.media.playback).toMatchObject({
    timestamp: 105,
    rate: 1.25,
    state: 'paused',
    sequence: 5,
  })
  expect(restored.instanceId).toBe(summary.sessionId)
  expect(restored.users).toEqual([])
  expect(restored.stream?.cid).toBe(42)
  const input = {
    clientId: 'host',
    username: 'name',
    roomId: room.id,
    requestId: 'join',
  }
  const join = (resumeToken: string) =>
    authorizeJoin(
      restored,
      { ...input, session: { instanceId: room.instanceId, resumeToken } },
      '',
      Date.now(),
    )
  expect(join('known')).toBeUndefined()
  expect(join('pending')).toBeUndefined()
  expect(join('other')).toMatchObject({ code: 'identity_conflict' })
  expect(
    authorizeJoin(restored, { ...input, clientId: 'removed' }, '', Date.now()),
  ).toMatchObject({ code: 'banned' })
  expect(
    authorizeJoin(restored, { ...input, clientId: 'other' }, '', Date.now()),
  ).toMatchObject({ code: 'password_required' })
})

it('旧快照按移除时的五分钟恢复，新快照沿用各自期限，不回溯采用新设置', () => {
  const room = buildMockRoom()
  room.writer.settings.banIpMinutes = 0
  room.writer.settings.banNameMinutes = 0
  const now = Date.now()
  const old = { ip: '192.0.2.1', username: '原昵称', bannedAt: now - 200_000 }
  const recent = [
    old,
    {
      ip: '192.0.2.2',
      username: '新昵称',
      bannedAt: now - 1,
      ipUntil: now + 6000,
      nameUntil: now + 9000,
    },
  ]
  const restored = restoreRoom(
    {
      summary: screening(room).summary,
      snapshot: { ...capture(room), recent },
    },
    room.writer,
  )
  const check = (ip: string, username: string, ms: number) =>
    authorizeJoin(
      restored,
      { clientId: 'fresh', username, roomId: room.id, requestId: 'new' },
      ip,
      now + ms,
    )
  expect(check('192.0.2.2', '其他', 5999)?.code).toBe('banned')
  expect(check('192.0.2.2', '其他', 6000)).toBeUndefined()
  expect(check('192.0.2.2', '新昵称', 8999)?.code).toBe('banned')
  expect(check('192.0.2.2', '新昵称', 9000)).toBeUndefined()
  expect(check(old.ip, '其他', 99999)?.code).toBe('banned')
  expect(check(old.ip, old.username, 100000)).toBeUndefined()
})
