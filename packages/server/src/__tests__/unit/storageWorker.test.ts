import { afterEach, expect, it, vi } from 'vitest'
import * as sqlite from '../../storage/database'
import { SnapshotError } from '../../storage/snapshots'
import { UnsupportedSchema } from '../../storage/migrations'
import { runWorker } from '../../storage/worker'
import type { Request } from '../../storage/messages'
import type { CloseRecord } from '@local-party/shared'

// Run the actual dispatcher in process. Only the worker's message port is local.
const port = vi.hoisted(() => ({ on: vi.fn(), postMessage: vi.fn() }))
vi.mock('node:worker_threads', () => ({
  parentPort: port,
  workerData: ':memory:',
}))
afterEach(() => vi.restoreAllMocks())

function start() {
  runWorker()
  const receive = port.on.mock.calls[0]![1]
  let serial = 0
  return (request: Request) => {
    const id = ++serial
    port.postMessage.mockClear()
    receive({ id, request })
    expect(port.postMessage).toHaveBeenCalledOnce()
    const reply = port.postMessage.mock.calls[0]![0]
    expect(reply.id).toBe(id)
    return reply
  }
}

it('SQLite 冲突后仍可查询旧记录，探测成功前拒绝后续写入且不暗中重放', () => {
  const send = start()
  const now = Date.now()
  const session = {
    sessionId: 'a'.repeat(20),
    roomLogRef: null,
    started: now,
    lastActive: now,
    peak: 2,
    gap: 0,
    together: null,
    ended: null,
    reason: null,
  }
  const record: CloseRecord = {
    sessionId: session.sessionId,
    operation: 'b'.repeat(32),
    at: now,
    people: 2,
    tasks: 0,
    reason: 'support',
    result: 'pending',
  }
  const create = { kind: 'create', change: { session } } as const
  const save = {
    kind: 'save',
    changes: [
      { session: { ...session, peak: 4, ended: now, reason: 'empty' } },
    ],
  } satisfies Request
  const read = () =>
    send({ kind: 'history', filters: { from: 0, to: now + 1, offset: 0 } })
      .value.rows
  expect(send({ kind: 'start' }).value).toEqual([])
  try {
    expect(send(create).error).toBeUndefined()
    expect(send({ kind: 'intent', record }).error).toBeUndefined()
    expect(send(create).error).toBe('constraint')
    expect(
      send({ kind: 'lookup', operation: record.operation }).value,
    ).toMatchObject(record)
    for (const request of [
      {
        kind: 'create',
        change: { session: { ...session, sessionId: 'c'.repeat(20) } },
      },
      save,
      { kind: 'checkpoint', rooms: [] },
      { kind: 'intent', record: { ...record, operation: 'e'.repeat(32) } },
    ] satisfies Request[])
      expect(send(request).error).toBe('paused')
    expect(send({ kind: 'probe' }).error).toBeUndefined()
    expect(
      send({ kind: 'lookup', operation: 'e'.repeat(32) }).value,
    ).toBeUndefined()
    expect(read()).toEqual([])
    expect(
      send({
        kind: 'create',
        change: { session: { ...session, sessionId: 'c'.repeat(20) } },
      }).error,
    ).toBeUndefined()
    expect(send(save).error).toBeUndefined()
    expect(read()).toMatchObject([{ sessionId: session.sessionId, peak: 4 }])
  } finally {
    send({ kind: 'stop' })
  }
})

it('存储错误只返回稳定分类，失败的探测不能开放写入，后续成功的探测可以恢复', () => {
  const fault = (fields: object) =>
    Object.assign(new Error('private/path including SQL and payload'), fields)
  const run = vi.fn()
  vi.spyOn(sqlite, 'database').mockReturnValue(run)
  const send = start()
  send({ kind: 'start' })
  const write = { kind: 'save', changes: [] } satisfies Request
  for (const [cause, category] of [
    [new SnapshotError('snapshot contents'), 'room_snapshot'],
    [new UnsupportedSchema('private/path'), 'schema'],
    [fault({ code: 'EACCES' }), 'permission'],
    [fault({ code: 'EPERM' }), 'permission'],
    [fault({ code: 'ENOSPC' }), 'full'],
    [fault({ errcode: 517 }), 'locked'],
    [fault({ errcode: 262 }), 'locked'],
    [fault({ errcode: 264 }), 'readonly'],
    [fault({ errcode: 266 }), 'io'],
    [fault({ errcode: 11 }), 'corrupt'],
    [fault({ errcode: 26 }), 'corrupt'],
    [fault({ errcode: 13 }), 'full'],
    [fault({ errcode: 14 }), 'open'],
    [fault({ errcode: 2067 }), 'constraint'],
    [fault({}), 'unknown'],
    ['private/path', 'unknown'],
  ] as const) {
    run.mockImplementationOnce(() => {
      throw cause
    })
    expect(send({ kind: 'probe' })).toEqual({
      id: expect.any(Number),
      error: category,
    })
    expect(send(write).error).toBe('paused')
  }
  expect(send({ kind: 'probe' }).error).toBeUndefined()
  expect(send(write).error).toBeUndefined()
})
