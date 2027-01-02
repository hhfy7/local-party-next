import { openJournal, type Journal } from '../../storage/journal'
import { randomBytes, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { createLogin } from '../../admin/login'
import { clientAddress } from '../../utils/clientAddress'
import { adminRouter } from '../../admin/router'
import { roomStore } from '../../state/roomStore'
import { buildMockRoom, buildMockUser } from '../utils/testUtils'
import { screening } from '../../sessions/screening'
import type { Dashboard } from '@local-party/shared'

const password = randomBytes(32).toString('base64url')
const salt = randomBytes(16)
const hash =
  salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex')
afterEach(() => vi.unstubAllEnvs())

it('直连忽略转发头，只允许指定的单跳代理，折叠 IPv4 映射和 IPv6 的不同写法', () => {
  const peer = '::ffff:127.0.0.1'
  vi.stubEnv('LP_TRUSTED_PROXY', '')
  expect(clientAddress()!(peer, '192.0.2.1')).toBe('127.0.0.1')
  vi.stubEnv('LP_TRUSTED_PROXY', '127.0.0.1')
  const address = clientAddress()!
  expect(address(peer, '192.0.2.1, 2001:DB8::01')).toBe('2001:db8::1')
  expect(address('192.0.2.2', '192.0.2.3')).toBe('192.0.2.2')
  expect(address(peer)).toBeUndefined()
  expect(address(peer, 'invalid')).toBeUndefined()
  vi.stubEnv('LP_TRUSTED_PROXY', 'true')
  expect(clientAddress()).toBeUndefined()
})

it('管理配置错误日志只记录分类，不包含哈希或代理输入', async () => {
  vi.stubEnv('LP_TRUSTED_PROXY', 'private-proxy')
  await withLoginServer('private-hash', async base => {
    expect((await fetch(base + '/api/admin/live')).status).toBe(503)
  })
  const entries = vi
    .mocked(console.error)
    .mock.calls.map(([line]) => JSON.parse(line))
  expect(entries).toMatchObject([
    { event: 'admin.disabled', code: 'invalid_admin_hash' },
    { event: 'admin.disabled', code: 'invalid_trusted_proxy' },
  ])
  expect(JSON.stringify(entries)).not.toContain('private')
})

it('同一地址串行验证，全局最多同时验证两个地址，完成后释放名额', async () => {
  const login = createLogin(hash)!
  const first = login('one', password)
  expect(await login('one', password)).toEqual({ retryAfter: 1 })
  const second = login('two', password)
  expect(await login('three', password)).toEqual({ retryAfter: 1 })
  expect(await Promise.all([first, second])).toEqual(['ok', 'ok'])
  expect(await login('three', password)).toBe('ok')
})

it('登录成功立即清除此前四次失败', async () => {
  const login = createLogin(hash)!
  const fail = () => login('one', 'wrong')
  for (let i = 0; i < 4; i++) expect(await fail()).toBe('invalid')
  expect(await login('one', password)).toBe('ok')
  expect(await fail()).toBe('invalid')
})

it('五分钟窗口只淘汰到期的失败，后一秒的记录仍计入封禁', async () => {
  const fail = createLogin(hash)!.bind(null, 'one', 'wrong')
  expect(await fail()).toBe('invalid')
  vi.advanceTimersByTime(1000)
  expect(await fail()).toBe('invalid')
  vi.advanceTimersByTime(299_000)
  for (let i = 0; i < 3; i++) expect(await fail()).toBe('invalid')
  expect(await fail()).toEqual({ retryAfter: 900 })
})

// Login and permission checks only read storage health. Every router still
// gets its own sessions and rate limits. Tests that write keep a private DB.
let readOnly: Journal | undefined
afterAll(async () => {
  await readOnly?.close()
})

async function withLoginServer(
  config: string,
  run: (base: string) => Promise<void>,
) {
  readOnly ??= await openJournal(':memory:')
  return withServer(config, run, readOnly)
}

async function withServer(
  config: string,
  run: (base: string, journal: Journal) => Promise<void>,
  shared?: Journal,
) {
  const journal = shared ?? (await openJournal(':memory:'))
  const app = express()
  const io = {
    to: () => ({ emit: vi.fn() }),
    in: () => ({ socketsLeave: vi.fn() }),
  } as unknown as Parameters<typeof adminRouter>[0]
  app.use('/api/admin', adminRouter(io, journal, config))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await run(
      'http://127.0.0.1:' + (server.address() as AddressInfo).port,
      journal,
    )
  } finally {
    server.close()
    await once(server, 'close')
    if (!shared) await journal.close()
  }
}

it('未配置、无效哈希或代理配置有误均禁用管理接口', async () => {
  vi.stubEnv('LP_TRUSTED_PROXY', 'true')
  await withLoginServer(hash, async base => {
    expect((await fetch(base + '/api/admin/live')).status).toBe(503)
  })
  vi.stubEnv('LP_TRUSTED_PROXY', '')
  for (const config of ['', 'invalid']) {
    await withLoginServer(config, async base => {
      expect((await fetch(base + '/api/admin/live')).status).toBe(503)
    })
  }
})

async function withProxy(
  run: (
    login: (key: string, ip?: string, origin?: string) => Promise<Response>,
    live: (cookie: string) => Promise<Response>,
  ) => Promise<void>,
) {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubEnv('LP_TRUSTED_PROXY', '127.0.0.1')
  await withLoginServer(hash, async base => {
    const login = (
      key: string,
      ip = '192.0.2.1',
      origin = base.replace('http:', 'https:'),
    ) =>
      fetch(base + '/api/admin/login', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'X-Local-Party': 'admin',
          'X-Forwarded-For': ip,
        },
        body: JSON.stringify({ password: key }),
      })
    await run(login, cookie =>
      fetch(base + '/api/admin/live', {
        headers: { cookie: cookie.split(';')[0] },
      }),
    )
  })
}

it('非法来源、代理地址和输入不发会话，成功会话在八小时整失效', async () => {
  await withProxy(async (login, live) => {
    expect(
      (await login(password, '192.0.2.1', 'https://other.invalid')).status,
    ).toBe(403)
    expect((await login(password, 'bad-address')).status).toBe(403)
    for (const invalid of ['', 'x'.repeat(257)]) {
      const denied = await login(invalid)
      expect(denied.status).toBe(400)
      expect(denied.headers.has('set-cookie')).toBe(false)
    }
    const response = await login(password)
    const cookie = response.headers.get('set-cookie')!
    expect(cookie).toMatch(/HttpOnly.*Secure.*SameSite=Strict/)
    expect(cookie).not.toContain(password)
    vi.advanceTimersByTime(8 * 3600_000 - 1)
    expect((await live(cookie)).status).toBe(200)
    vi.advanceTimersByTime(1)
    expect((await live(cookie)).status).toBe(401)
  })
})

it('同一 IP 第五次失败即封禁，正确口令也要等解禁，其他地址及原有会话不受影响', async () => {
  await withProxy(async (login, live) => {
    const cookie = (await login(password)).headers.get('set-cookie')!
    for (let i = 1; i <= 4; i++) expect((await login('wrong')).status).toBe(401)
    const fifth = await login('wrong')
    expect(fifth.status).toBe(429)
    expect(fifth.headers.get('retry-after')).toBe('900')
    vi.advanceTimersByTime(899_000)
    const denied = await login(password, '::ffff:192.0.2.1')
    expect(denied.status).toBe(429)
    expect(denied.headers.get('retry-after')).toBe('1')
    expect(denied.headers.get('set-cookie')).toBeNull()
    expect((await live(cookie)).status).toBe(200)
    expect((await login(password, '192.0.2.2')).status).toBe(200)
    vi.advanceTimersByTime(1000)
    expect((await login(password)).status).toBe(200)
  })
})

async function loginAdmin(base: string) {
  const headers = {
    Origin: base,
    'Content-Type': 'application/json',
    'X-Local-Party': 'admin',
  }
  const login = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ password }),
  })
  expect(login.status).toBe(200)
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  return { ...headers, cookie }
}

it('关房确认前成员变化返回 409，房间保留且不写入关房意图', async () => {
  vi.useRealTimers()
  await withServer(hash, async base => {
    const headers = await loginAdmin(base)
    const host = buildMockUser()
    const room = roomStore.createRoom(
      buildMockRoom({
        instanceId: 'a'.repeat(20),
        hostId: host.id,
        users: [host],
      }),
    )
    try {
      const live = await fetch(base + '/api/admin/live', { headers })
      const board = (await live.json()) as Dashboard
      const { sessionId, impact } = board.rooms[0]!
      roomStore.addMember(room, buildMockUser())
      const operation = 'b'.repeat(32)
      const close = await fetch(base + '/api/admin/close', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionId,
          impact,
          operation,
          reason: 'support',
        }),
      })
      expect(close.status).toBe(409)
      expect(roomStore.getRoom(room.id)?.users).toHaveLength(2)
      const lookup = await fetch(base + '/api/admin/operations/' + operation, {
        headers,
      })
      expect(lookup.status).toBe(404)
    } finally {
      roomStore.deleteRoom(room.id)
    }
  })
})

it('查已滚出实时列表的分享时只补入原场次，同号新房不继承任务', async () => {
  vi.useRealTimers()
  await withServer(hash, async (base, journal) => {
    const headers = await loginAdmin(base)
    const room = roomStore.createRoom(
      buildMockRoom({
        instanceId: 'a'.repeat(20),
        writer: journal,
      }),
    )
    try {
      const session = screening(room)
      await session.create()
      const taskId = 'b'.repeat(20)
      const diagnosis = { checkpoint: 'write' as const, arrivedAt: Date.now() }
      await journal.save([
        {
          session: session.summary,
          task: {
            taskId,
            sender: 'A',
            receiver: 'B',
            started: Date.now(),
            updated: Date.now(),
            step: 'transferring',
            status: 'failed',
            failure: 'storage',
            side: 'receiver',
            diagnosis,
          },
        },
      ])
      const lookup = async (number = taskId) => {
        const response = await fetch(
          base + '/api/admin/live?number=' + number,
          { headers },
        )
        expect(response.status).toBe(200)
        const board = (await response.json()) as Dashboard
        return board.rooms[0]!
      }
      expect(await lookup()).toMatchObject({
        sessionId: room.instanceId,
        recentTasks: [{ taskId, diagnosis }],
      })
      // 补查结果只属于当前响应，不能污染后续普通轮询。
      const live = await fetch(base + '/api/admin/live', { headers })
      expect(
        ((await live.json()) as Dashboard).rooms[0]?.recentTasks ?? [],
      ).toHaveLength(0)
      const read = vi.spyOn(journal, 'liveTask')
      for (const tail of ['invalid', taskId + '&number=' + taskId]) {
        const invalid = await fetch(base + '/api/admin/live?number=' + tail, {
          headers,
        })
        expect(invalid.status).toBe(400)
      }
      expect((await lookup(room.instanceId)).sessionId).toBe(room.instanceId)
      const active = 'd'.repeat(20)
      session.transfers.invite(
        { id: 'new', taskId: active },
        buildMockUser(),
        buildMockUser(),
        100,
      )
      expect((await lookup(active)).tasks).toMatchObject([{ taskId: active }])
      session.transfers.finish('new', { status: 'completed' })
      expect((await lookup(active)).recentTasks).toMatchObject([
        { taskId: active, status: 'completed' },
      ])
      expect(read).not.toHaveBeenCalled()
      expect((await lookup()).recentTasks?.map(t => t.taskId)).toEqual([
        active,
        taskId,
      ])
      expect(read).toHaveBeenCalledWith(taskId)
      // 模拟新场已创建、原场的结场记录仍在排队。
      session.beginClose()
      const newer = roomStore.createRoom(
        buildMockRoom({ id: room.id, instanceId: 'c'.repeat(20) }),
      )
      expect(await journal.liveTask(taskId)).toMatchObject({
        sessionId: room.instanceId,
      })
      const current = await lookup()
      expect(current.sessionId).toBe(newer.instanceId)
      expect(current.recentTasks ?? []).toHaveLength(0)
    } finally {
      roomStore.deleteRoom(room.id)
    }
  })
})

it('历史接口只接受安全的分页范围和已知查询模式', async () => {
  vi.useRealTimers()
  await withServer(hash, async (base, journal) => {
    const { cookie } = await loginAdmin(base)
    const query = (filter: string) =>
      fetch(base + '/api/admin/history?' + filter, { headers: { cookie } })
    expect((await query('query=' + 'a'.repeat(2048))).status).toBe(200)
    for (const filter of [
      'offset=-1',
      'taskOffset=2.5',
      'eventOffset=-4',
      'eventOffset=9007199254740992',
      'summaryOnly=true',
      'query=' + 'a'.repeat(2049),
      'query=one&query=two',
      'sessionId=invalid',
      'from=1.5',
      'from=5&to=5',
      'from=5&to=2',
      'selected=invalid',
      'problem=bogus',
    ]) {
      expect((await query(filter)).status, filter).toBe(400)
    }
    vi.spyOn(journal, 'history').mockRejectedValueOnce(
      new Error('private/database.sqlite'),
    )
    const failed = await query('offset=0')
    expect(failed.status).toBe(503)
    expect(await failed.json()).toEqual({ error: '管理请求暂时无法完成' })
    expect(
      await (await query('eventOffset=200&taskOffset=50&summaryOnly=1')).json(),
    ).toMatchObject({ rows: [], selected: null, tasks: [], events: [] })
    const first = 'a'.repeat(20)
    const second = 'b'.repeat(20)
    for (const id of [first, second, 'c'.repeat(20)]) {
      const room = buildMockRoom({
        instanceId: id,
        name: '午场',
        writer: journal,
      })
      const session = screening(room)
      await session.create()
      if (id !== second) session.event('buffering', 'guest', 'started')
      await session.end('empty')
    }
    const search = async (params: string) => (await query(params)).json()
    expect(
      await search(
        'query=午场&problem=buffering&sessionId=' +
          first +
          '&selected=' +
          second,
      ),
    ).toMatchObject({
      rows: [{ sessionId: first, problems: ['buffering'] }],
      selected: { sessionId: second },
    })
    expect(await search('query=夜场&problem=buffering')).toMatchObject({
      rows: [],
    })
    expect(
      await search('query=午场&problem=buffering&sessionId=' + second),
    ).toMatchObject({ rows: [] })
  })
})

it('管理接口拒绝无效关房请求，不写意图，合法操作仍能关房并按原编号查证', async () => {
  vi.useRealTimers()
  await withServer(hash, async (base, journal) => {
    const headers = await loginAdmin(base)
    const host = buildMockUser()
    const room = roomStore.createRoom(
      buildMockRoom({
        instanceId: 'a'.repeat(20),
        writer: journal,
        hostId: host.id,
        users: [host],
      }),
    )
    try {
      const live = await fetch(base + '/api/admin/live', { headers })
      const { sessionId, impact } = ((await live.json()) as Dashboard).rooms[0]!
      const operation = 'b'.repeat(32)
      const close = (extra: object) =>
        fetch(base + '/api/admin/close', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sessionId,
            impact,
            operation,
            reason: 'support',
            ...extra,
          }),
        })
      const lookup = (id: string) =>
        fetch(base + '/api/admin/operations/' + id, { headers })
      for (const [body, status] of [
        ['{', 400],
        [JSON.stringify({ impact: 'x'.repeat(2048) }), 413],
      ] as const) {
        const response = await fetch(base + '/api/admin/close', {
          method: 'POST',
          headers,
          body,
        })
        expect(response.status).toBe(status)
        expect(await response.json()).toEqual({ error: '管理请求暂时无法完成' })
        expect(roomStore.getRoom(room.id)).toBe(room)
      }
      for (const invalid of [
        { sessionId: 'bad' },
        { operation: 'not-an-operation' },
        { reason: 'unrecognized' },
        { impact: [] },
        { impact: 'x'.repeat(513) },
      ]) {
        expect((await close(invalid)).status, JSON.stringify(invalid)).toBe(400)
        expect(roomStore.getRoom(room.id)).toBe(room)
      }
      expect((await lookup('bad')).status).toBe(400)
      expect((await lookup(operation)).status).toBe(404)
      const result = await close({})
      expect(result.status).toBe(200)
      expect(await result.json()).toMatchObject({
        sessionId,
        operation,
        result: 'closed',
      })
      expect(roomStore.getRoom(room.id)).toBeUndefined()
      expect(await (await lookup(operation)).json()).toMatchObject({
        sessionId,
        operation,
        result: 'closed',
      })
      const logout = await fetch(base + '/api/admin/logout', {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(logout.status).toBe(200)
      expect((await lookup(operation)).status).toBe(401)
      expect((await close({})).status).toBe(401)
    } finally {
      roomStore.deleteRoom(room.id)
    }
  })
})

it('系统设置要求登录及同源，拒绝非法值和过期版本，并发提交只有一次生效', async () => {
  vi.useRealTimers()
  await withServer(hash, async (base, journal) => {
    const url = base + '/api/admin/settings'
    expect((await fetch(url)).status).toBe(401)
    const headers = await loginAdmin(base)
    const get = async () => (await fetch(url, { headers })).json()
    const initial = await get()
    expect(initial).toEqual({
      revision: 0,
      values: {
        hostRecoverySeconds: 60,
        emptyRoomMinutes: 5,
        inviteMinutes: 3,
        createsPerMinute: 5,
        joinsPerMinute: 30,
        failuresPerMinute: 5,
        cooldownSeconds: 60,
        banIpMinutes: 5,
        banNameMinutes: 5,
      },
    })
    const save = async (values: unknown, overrides = {}) =>
      (
        await fetch(url, {
          method: 'POST',
          headers: { ...headers, ...overrides },
          body: JSON.stringify({ revision: 0, values }),
        })
      ).status
    const original = journal.settings
    const changed = { ...original, inviteMinutes: 7 }
    expect(await save(changed, { cookie: '' })).toBe(401)
    expect(await save(changed, { Origin: 'https://other.invalid' })).toBe(403)
    for (const bad of [
      {},
      null,
      { ...changed, hostRecoverySeconds: 301 },
      { ...changed, banIpMinutes: -1 },
      { ...changed, inviteMinutes: 0 },
      { ...changed, joinsPerMinute: 2.5 },
      { ...changed, extra: 1 },
      { ...changed, banNameMinutes: '1' },
    ]) {
      expect(await save(bad)).toBe(400)
    }
    expect(await get()).toEqual(initial)
    expect((await Promise.all([save(changed), save(changed)])).sort()).toEqual([
      200, 409,
    ])
    expect(await save(original)).toBe(409)
    expect(await get()).toEqual({ revision: 1, values: changed })
    expect(journal.settings).toEqual(changed)
  })
})
