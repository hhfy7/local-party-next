import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { logRef } from '../../logger'
import { capture } from '../../state/recovery'
import { restoreRooms } from '../../state/roomLifecycle'
import { authorizeJoin } from '../../state/roomAdmission'
import { roomStore } from '../../state/roomStore'
import { database } from '../../storage/database'
import type { Journal } from '../../storage/journal'
import { buildMockRoom, createMockServer } from '../utils/testUtils'

const files: string[] = []
afterEach(() => {
  for (const room of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(room)
  for (const dir of files.splice(0))
    rmSync(dir, { recursive: true, force: true })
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
  run({ kind: 'create', change: { session: saved.summary } })
  run({ kind: 'checkpoint', rooms: [saved] })
  return { file, run, saved }
}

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
    { name: 'new', password: '4321' },
  ])
  next({ kind: 'stop' })
  vi.advanceTimersByTime(300000)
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

it('关房立即删除，迟到的快照不能重新创建已关闭场次', () => {
  const { file, run, saved } = fixture()
  run({
    kind: 'save',
    changes: [
      { session: { ...saved.summary, reason: 'admin', ended: Date.now() } },
    ],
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
  restoreRooms(
    createMockServer() as unknown as Parameters<typeof restoreRooms>[0],
    { ...room.writer, restored: [saved] } as unknown as Journal,
  )
  const restored = roomStore.getRoom(room.id)!
  expect(restored.media.playback).toMatchObject({
    timestamp: 105,
    rate: 1.25,
    state: 'paused',
    sequence: 5,
  })
  expect(logRef(restored)).toBe(saved.summary.roomLogRef)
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
