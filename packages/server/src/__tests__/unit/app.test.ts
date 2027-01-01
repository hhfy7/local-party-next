import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { afterEach, expect, it, vi } from 'vitest'
import { createPartyServer } from '../../app'
import { leaveRoom } from '../../state/roomMembership'
import { roomStore } from '../../state/roomStore'
import type { RoomState } from '../../state/RoomState'
import { screening } from '../../sessions/screening'
import {
  buildMockRoom,
  buildMockUser,
  createMockServer,
  createMockSocket,
} from '../utils/testUtils'

function createRoom(writer?: RoomState['writer']) {
  const host = buildMockUser({ id: 'host' })
  return roomStore.createRoom(
    buildMockRoom({
      ...(writer && { writer }),
      users: [host],
      hostId: host.id,
      hostMemberId: host.clientId,
    }),
  )
}

afterEach(() => {
  roomStore.setDraining(false)
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

it('前端静态资源按字节数压缩和缓存，邀请预览排除凭据、无效场次与不可信转发头', async () => {
  vi.useRealTimers()
  const dir = mkdtempSync(join(tmpdir(), 'party-invite-'))
  const entry =
    '<html><head><title>Local Party</title></head><body>app</body></html>'
  writeFileSync(join(dir, 'index.html'), entry)
  writeFileSync(join(dir, 'build-time.txt'), 'fixture')
  mkdirSync(join(dir, 'assets'))
  // 1023 bytes of UTF-8, though the number of JS characters is much smaller.
  const small = '// ' + '片'.repeat(340)
  const scripts = { 'runtime-v1.js': small, 'movie-v1.js': small + '\n' }
  for (const [name, source] of Object.entries(scripts))
    writeFileSync(join(dir, 'assets', name), source)
  const { httpServer, close } = await createPartyServer(dir, ':memory:', '')
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string') throw Error('未开始监听')
    const base = 'http://127.0.0.1:' + address.port + '/local-party/'
    const root = await fetch(new URL('/', base), { redirect: 'manual' })
    expect(root.status).toBe(301)
    expect(root.headers.get('location')).toBe('/local-party/')
    const malformed = await fetch(base + 'room/%ff?session=private-value')
    expect(malformed.status).toBe(400)
    expect(await malformed.text()).toBe('Bad Request')
    for (const [name, accept, encoding] of [
      ['runtime-v1.js', 'gzip', null],
      ['movie-v1.js', 'gzip', 'gzip'],
      ['movie-v1.js', 'identity', null],
    ] as const) {
      const asset = await fetch(base + 'assets/' + name, {
        headers: { 'Accept-Encoding': accept },
      })
      expect(asset.status).toBe(200)
      expect(asset.headers.get('cache-control')).toMatch(
        /max-age=31536000.*immutable/,
      )
      expect(asset.headers.get('content-encoding')).toBe(encoding)
      expect(await asset.text()).toBe(scripts[name])
    }
    for (const path of ['build-time.txt', 'admin', '']) {
      const response = await fetch(base + path)
      expect(response.headers.get('cache-control')).toContain('no-cache')
      expect(await response.text()).toBe(
        path === 'build-time.txt' ? 'fixture' : entry,
      )
    }
    const session = '0123456789abcdef0123'
    const preview = async (
      host: string,
      path = 'room/AB123?session=' + session + '&token=secret&private=1',
    ) => {
      const request = get(base + path, {
        headers: {
          Host: host,
          'X-Forwarded-Host': 'untrusted.invalid',
          'X-Forwarded-Proto': 'http',
        },
      })
      const [response] = await once(request, 'response')
      expect(response.statusCode).toBe(200)
      expect(response.headers['cache-control']).toBe('no-cache')
      return text(response)
    }
    const html = await preview('cinema.example:8443')
    expect(html).toContain('property="og:title" content="来一起看电影吧"')
    expect(html).toContain(
      'property="og:image" content="https://cinema.example:8443/local-party/invite.jpg"',
    )
    expect(html).toContain('property="og:locale" content="zh_CN"')
    expect(html).toContain(
      'property="og:url" content="https://cinema.example:8443/local-party/room/AB123?session=' +
        session +
        '"',
    )
    expect(html.replace(/<meta property="og:url"[^>]+>/, '')).not.toMatch(
      /AB123|0123456789abcdef0123/,
    )
    expect(html).not.toMatch(/private|secret|untrusted|token=|canonical/)
    expect(
      await preview('localhost:3000', 'room/ab123/?other=ignored'),
    ).toContain(
      'property="og:url" content="http://localhost:3000/local-party/room/AB123"',
    )
    for (const path of [
      'room/AB123?session=invalid',
      'room/AB123?session=' + session + '&session=other',
      'room/A%22BCD',
      'room/AA',
    ]) {
      expect(await preview('cinema.example', path)).toBe(entry)
    }
    expect(await preview('[::1]:3000')).toContain(
      'http://[::1]:3000/local-party/invite.jpg',
    )
    for (const value of [
      'user@host',
      'bad"tag',
      'evil/abc',
      'host:654321',
      'host:65536',
    ])
      expect(await preview(value)).toBe(entry)
  } finally {
    await close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('拒绝把数据库放进静态目录，在生成数据库文件之前终止启动', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'party-static-'))
  const file = join(dir, 'assets', '..', 'party.sqlite')
  try {
    await expect(createPartyServer(dir, file, '')).rejects.toThrow(
      '数据库必须存放在前端静态目录以外',
    )
    expect(existsSync(join(dir, 'party.sqlite'))).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('单人房间断线后，60 秒保护期内仍计入活动房间，期满仅保留空房', () => {
  vi.useFakeTimers()
  const room = createRoom()
  leaveRoom(
    createMockServer() as unknown as Parameters<typeof leaveRoom>[0],
    createMockSocket({ id: room.hostId }) as unknown as Parameters<
      typeof leaveRoom
    >[1],
  )
  expect(room.users).toHaveLength(0)
  vi.advanceTimersByTime(59_999)
  expect(roomStore.activeRoomCount()).toBe(1)
  vi.advanceTimersByTime(1)
  expect(roomStore.activeRoomCount()).toBe(0)
  expect(roomStore.getRoom(room.id)?.users).toEqual([])
})

it('维护排空时保留已有房间，健康检查和恢复接口反映实际活动数', async () => {
  vi.useRealTimers()
  const { httpServer, close } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string')
      throw new Error('服务未监听 TCP')
    const base = 'http://127.0.0.1:' + address.port
    async function request(path: string, method = 'GET') {
      const response = await fetch(base + path, { method })
      expect(response.status).toBe(200)
      return response.json()
    }
    const health = {
      maintenanceDeadline: null,
      ready: true,
      draining: false,
      activeRooms: 0,
      storageWritable: true,
      storageWorkerAlive: true,
      canCreateRoom: true,
      pendingWrites: 0,
      dropped: 0,
    }
    expect(await request('/health')).toEqual(health)
    const room = createRoom()
    expect(await request('/maintenance/drain', 'POST')).toEqual({
      activeRooms: 1,
    })
    expect(await request('/health')).toEqual({
      ...health,
      canCreateRoom: false,
      draining: true,
      activeRooms: 1,
    })
    const schedule = await fetch(base + '/maintenance/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deadline: Date.now() + 60000 }),
    })
    expect(schedule.status).toBe(409)
    expect(await request('/health')).toMatchObject({
      draining: true,
      maintenanceDeadline: null,
      activeRooms: 1,
    })
    roomStore.deleteRoom(room.id)
    expect(await request('/maintenance/resume', 'POST')).toEqual({
      activeRooms: 0,
    })
    expect(await request('/health')).toEqual(health)
  } finally {
    await close()
  }
})

it('发布前快照失败返回 503，保留在线房间并允许按新状态重新保存', async () => {
  vi.useRealTimers()
  const { httpServer, close, journal } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string') throw Error('服务未监听 TCP')
    const base = 'http://127.0.0.1:' + address.port
    const checkpoint = () =>
      fetch(base + '/maintenance/checkpoint', { method: 'POST' })
    const room = createRoom(journal)
    await screening(room).create()
    const save = vi.spyOn(journal, 'checkpoint').mockResolvedValueOnce(false)
    const failed = await checkpoint()
    expect(failed.status).toBe(503)
    expect(await failed.json()).toEqual({ activeRooms: 1 })
    expect(roomStore.getRoom(room.id)).toBe(room)
    room.name = '新片场'
    const retried = await checkpoint()
    expect(retried.status).toBe(200)
    expect(await retried.json()).toEqual({ activeRooms: 1 })
    expect(save).toHaveBeenLastCalledWith([
      expect.objectContaining({ name: '新片场' }),
    ])
    expect(await (await fetch(base + '/health')).json()).toMatchObject({
      draining: false,
      canCreateRoom: true,
    })
  } finally {
    await close()
  }
})

it('记录线程退出只告警一次，保留存活状态并明确禁止新建，不能误报恢复', async () => {
  vi.useRealTimers()
  const post = vi.spyOn(Worker.prototype, 'postMessage')
  const { httpServer, close, journal } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string') throw Error('未开始监听')
    const worker = post.mock.contexts[0] as Worker
    await worker.terminate()
    await journal.retry()
    const health = await fetch('http://127.0.0.1:' + address.port + '/health')
    expect(await health.json()).toMatchObject({
      ready: true,
      draining: false,
      storageWorkerAlive: false,
      storageWritable: false,
      canCreateRoom: false,
    })
    expect(
      vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(line)),
    ).toMatchObject([{ event: 'storage.worker_exited', pendingWrites: 0 }])
    expect(console.info).not.toHaveBeenCalled()
  } finally {
    post.mockRestore()
    await close()
  }
})

it('计划发布只认最早的截止时间，拒绝提前、过时和已取消的定时切换，失联后解锁', async () => {
  vi.useRealTimers()
  const { httpServer, close } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string') throw Error('服务未监听 TCP')
    const base = 'http://127.0.0.1:' + address.port
    const post = (action: string, deadline?: number) =>
      fetch(base + '/maintenance/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadline }),
      })
    const health = async () => (await fetch(base + '/health')).json()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const end = Date.now() + 1_200_000
    for (const invalid of [undefined, Date.now(), end + 1])
      expect((await post('schedule', invalid)).status).toBe(400)
    expect(await (await post('schedule', end)).json()).toEqual({
      activeRooms: 0,
      deadline: end,
    })
    const room = createRoom()
    const raced = await fetch(base + '/maintenance/drain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onlyIfIdle: true }),
    })
    expect(await raced.json()).toEqual({ activeRooms: 1, skipped: true })
    expect(await health()).toMatchObject({
      maintenanceDeadline: end,
      canCreateRoom: true,
    })
    roomStore.deleteRoom(room.id)
    vi.advanceTimersByTime(899_999)
    expect(await health()).toMatchObject({ canCreateRoom: true })
    expect((await post('drain', end)).status).toBe(409)
    expect(await (await post('schedule', end + 5000)).json()).toMatchObject({
      deadline: end,
    })
    vi.advanceTimersByTime(1)
    expect(await health()).toMatchObject({
      draining: true,
      canCreateRoom: false,
    })
    vi.advanceTimersByTime(300_000)
    expect((await post('drain', end - 1)).status).toBe(409)
    expect((await post('drain', end)).status).toBe(200)
    await post('resume')
    expect((await post('drain', end)).status).toBe(409)
    expect(await health()).toMatchObject({
      canCreateRoom: true,
      maintenanceDeadline: null,
    })
    await post('schedule', Date.now() + 60_000)
    vi.advanceTimersByTime(179_999)
    expect(await health()).toMatchObject({ canCreateRoom: false })
    vi.advanceTimersByTime(1)
    expect(await health()).toMatchObject({
      canCreateRoom: true,
      maintenanceDeadline: null,
    })
  } finally {
    vi.useRealTimers()
    await close()
  }
})
