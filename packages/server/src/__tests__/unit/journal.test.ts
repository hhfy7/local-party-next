import { itemAt } from '../utils/testUtils'
import { Worker } from 'node:worker_threads'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Backlog, capacity } from '../../storage/backlog'
import { Journal } from '../../storage/journal'
import type { Change } from '../../sessions/records'
import type { Activity, TaskRecord } from '@local-party/shared'

const files: string[] = []
const filters = {
  from: 0,
  to: Number.MAX_SAFE_INTEGER,
  offset: 0,
  sessionId: 'a'.repeat(20),
}
function change(kind: Activity): Change {
  const now = Date.now()
  return {
    session: {
      sessionId: filters.sessionId,
      roomLogRef: null,
      started: now,
      lastActive: now,
      peak: 2,
      gap: 0,
      together: null,
      ended: kind === 'empty' ? now : null,
      reason: kind === 'empty' ? 'empty' : null,
    },
    event: { kind, at: now, member: null, outcome: null },
  }
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of files.splice(0))
    rmSync(dir, { force: true, recursive: true })
})
async function open(file = ':memory:') {
  const journal = new Journal(file)
  await journal.start()
  await journal.create(change('created'))
  return journal
}
// Duplicate key pauses the real Worker in exactly the same way as a failed transaction.
const fail = (j: Journal) =>
  expect(j.create(change('created'))).rejects.toThrow()

it.each([0, 1, 3])(
  '停服与补写的第 %i 批重叠时排空记录，重启后确认结束时间（0 为探测）',
  async phase => {
    const dir = mkdtempSync(join(tmpdir(), 'party-flush-'))
    files.push(dir)
    const file = join(dir, 'test.sqlite')
    const j = await open(file)
    await fail(j)
    for (let i = 0; i < 100; i++) await j.save([change('matched')])
    // Stop after the chosen message was posted, before its response arrives.
    const sent = Promise.withResolvers<void>()
    const post = Worker.prototype.postMessage
    let batch = 0
    vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (
      this: Worker,
      message,
    ) {
      post.call(this, message)
      const { kind } = message.request
      if (
        (kind === 'probe' && phase === 0) ||
        (kind === 'save' && ++batch === phase)
      )
        sent.resolve()
    })
    const retry = j.retry()
    await sent.promise
    const end = j.save([change('empty')])
    await Promise.all([end, retry, j.close()])
    const reader = new Journal(file)
    await reader.start()
    try {
      const page = await reader.history(filters)
      expect(page.events.map(e => e.kind)).toEqual([
        'created',
        ...Array(100).fill('matched'),
        'empty',
      ])
      expect(page.selected).toMatchObject({
        reason: 'empty',
        ended: expect.any(Number),
        gap: 1,
      })
    } finally {
      await reader.close()
    }
  },
)

it('满队列补写中收到关房记录，首批失败后完整重试，只淘汰最早未发出的普通记录', async () => {
  const queue = new Backlog()
  const pending = Array.from({ length: capacity }, (_, order) => {
    const record = change('matched')
    record.session.lastActive += order
    queue.append({ order, changes: [record] })
    return record
  })
  const write = Promise.withResolvers<void>()
  let sent = 0
  const attempt = queue.commitNext(batch => {
    sent = batch.length
    return write.promise
  })
  expect(sent).toBeGreaterThan(0)
  const end = change('empty')
  queue.append({ order: capacity, changes: [end] })
  write.reject(Error('写入失败'))
  await expect(attempt).rejects.toThrow('写入失败')

  const replayed: Change[] = []
  while (queue.length) {
    await queue.commitNext(async batch => {
      replayed.push(...batch)
    })
  }
  expect(replayed).toEqual([
    ...pending.slice(0, sent),
    ...pending.slice(sent + 1),
    end,
  ])
})

it('全为终态的满队列拒绝普通记录，新的结场只挤掉最早一笔任务终态', async () => {
  const queue = new Backlog()
  const task: TaskRecord = {
    sender: 'A',
    receiver: 'B',
    taskId: 'first',
    status: 'completed',
    step: 'confirming',
    started: Date.now(),
    updated: Date.now(),
    side: null,
    failure: null,
  }
  for (let order = 0; order < capacity; order++) {
    const record =
      order === 1 || order === 2
        ? { ...change('task'), task: { ...task, taskId: String(order) } }
        : change('empty')
    queue.append({ order, changes: [record] })
  }
  queue.append({ order: capacity, changes: [change('matched')] })
  queue.append({ order: capacity + 1, changes: [change('empty')] })
  const replayed: Change[] = []
  while (queue.length)
    await queue.commitNext(async batch => {
      replayed.push(...batch)
    })
  expect(replayed.filter(c => c.session.reason === 'empty')).toHaveLength(
    capacity - 1,
  )
  expect(
    replayed.filter(c => !c.session.reason).map(c => c.task?.taskId),
  ).toEqual(['2'])
})

it('记录服务暂停时拒绝建房与关房，恢复后不会补执行先前拒绝的操作', async () => {
  const j = await open()
  try {
    await fail(j)
    const operation = 'f'.repeat(32)
    const create = change('created')
    create.session.sessionId = 'b'.repeat(20)
    const intent = {
      operation,
      sessionId: filters.sessionId,
      at: Date.now(),
      reason: 'support',
      result: 'pending',
      people: 1,
      tasks: 0,
    } as const
    const post = vi.spyOn(Worker.prototype, 'postMessage')
    await expect(j.create(create)).rejects.toThrow('数据库不可写')
    await expect(j.intent(intent)).rejects.toThrow('数据库不可写')
    expect(post).not.toHaveBeenCalled()
    await j.retry()
    expect(j.writable).toBe(true)
    expect(await j.lookup(operation)).toBeUndefined()
    await expect(j.create(create)).resolves.toBeUndefined()
    await expect(j.intent(intent)).resolves.toBeUndefined()
    expect(await j.lookup(operation)).toMatchObject(intent)
  } finally {
    await j.close()
  }
})

it('旧写入回执晚于结场时按提交顺序补写，重复恢复不会重复记录', async () => {
  const j = await open()
  try {
    const failure = fail(j)
    const prior = [j.save([change('joined')]), j.save([change('left')])]
    await failure
    const end = j.save([change('empty')])
    await Promise.all([...prior, end, j.retry(), j.retry()])
    expect((await j.history(filters)).events.map(e => e.kind)).toEqual([
      'created',
      'joined',
      'left',
      'empty',
    ])
  } finally {
    await j.close()
  }
})

it('投递同步失败时立刻拦住紧随其后的结场，补写不能落在结场之后', async () => {
  const j = await open()
  try {
    vi.spyOn(Worker.prototype, 'postMessage').mockImplementationOnce(() => {
      throw Error('private path')
    })
    const prior = j.save([change('joined')])
    const end = j.save([change('empty')])
    await Promise.all([prior, end])
    await j.retry()
    expect((await j.history(filters)).events.map(e => e.kind)).toEqual([
      'created',
      'joined',
      'empty',
    ])
    expect(
      JSON.parse(itemAt(vi.mocked(console.warn).mock.calls, 0)[0]),
    ).toMatchObject({
      event: 'storage.unavailable',
      code: 'dispatch',
      action: 'save',
    })
    expect(itemAt(vi.mocked(console.warn).mock.calls, 0)[0]).not.toContain(
      'private',
    )
  } finally {
    await j.close()
  }
})

it('队满时任务终态和场次结束优先于任务中间状态，明确记录丢弃和恢复', async () => {
  const j = await open()
  try {
    await fail(j)
    for (let i = 0; i < 1025; i++) {
      const task: TaskRecord = {
        transferLogRef: null,
        taskId: 'task' + Math.floor(i / 5),
        sender: 'A',
        receiver: 'B',
        step: 'transferring',
        started: Date.now(),
        updated: Date.now(),
        status: i % 5 === 4 ? 'completed' : 'transferring',
        side: null,
        failure: null,
      }
      await j.save([{ ...change('task'), task }])
    }
    await j.save([change('empty')])
    await j.retry()
    const page = await j.history(filters)
    expect(page.rows[0]).toMatchObject({
      completed: 205,
      total: 205,
      gap: 1,
      reason: 'empty',
    })
    const warnings = vi
      .mocked(console.warn)
      .mock.calls.map(([line]) => JSON.parse(line))
    const info = vi
      .mocked(console.info)
      .mock.calls.map(([line]) => JSON.parse(line))
    expect(warnings.map(e => e.event)).toEqual([
      'storage.unavailable',
      'storage.backlog_dropped',
    ])
    expect(info).toMatchObject([
      { event: 'storage.recovered', dropped: 2, replayed: 1024 },
    ])
    expect(JSON.stringify([warnings, info])).not.toMatch(
      /UNIQUE|sessions\.|sqlite|aaaaaaaaaaaaaaaaaaaa/i,
    )
  } finally {
    await j.close()
  }
})

it('补写中途再次故障只重发未提交的批次，恢复计数覆盖整次故障', async () => {
  const j = await open()
  try {
    await fail(j)
    for (let i = 0; i < 68; i++)
      await j.save([change(i % 2 ? 'left' : 'joined')])
    const post = Worker.prototype.postMessage
    let saves = 0
    vi.spyOn(Worker.prototype, 'postMessage').mockImplementation(function (
      this: Worker,
      message,
    ) {
      if (message.request.kind === 'save' && ++saves === 2)
        throw Error('private device path')
      post.call(this, message)
    })
    await j.retry()
    expect(j.health).toMatchObject({
      storageWritable: false,
      pendingWrites: 36,
    })
    expect(console.info).not.toHaveBeenCalled()
    await j.save([change('empty')])
    await j.retry()
    expect(j.health).toMatchObject({ storageWritable: true, pendingWrites: 0 })
    const page = await j.history(filters)
    expect(page.events.map(e => e.kind)).toEqual([
      'created',
      ...Array.from({ length: 68 }, (_, i) => (i % 2 ? 'left' : 'joined')),
      'empty',
    ])
    expect(console.warn).toHaveBeenCalledOnce()
    expect(
      JSON.parse(itemAt(vi.mocked(console.info).mock.calls, 0)[0]),
    ).toMatchObject({
      event: 'storage.recovered',
      replayed: 69,
      dropped: 0,
    })
  } finally {
    await j.close()
  }
})

it('退出时仍不可写必须报告未保存数量，不能记录虚假的恢复', async () => {
  const j = await open()
  await fail(j)
  await j.save([change('empty')])
  vi.spyOn(Worker.prototype, 'postMessage').mockImplementationOnce(() => {
    throw Error('private path')
  })
  await expect(j.close()).rejects.toMatchObject({ code: 'unsaved' })
  expect(console.info).not.toHaveBeenCalled()
  expect(
    vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(line)),
  ).toMatchObject([{ event: 'storage.unsaved', pendingWrites: 1 }])
})

it('启动被独占锁阻止时只传回稳定分类，不把数据库路径透传给日志', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'party-locked-'))
  files.push(dir)
  const file = join(dir, 'private.sqlite')
  const j = await open(file)
  try {
    const other = new Journal(file)
    await expect(other.start()).rejects.toMatchObject({ code: 'locked' })
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    await j.close()
  }
})

it('在途请求达到容量时先暂停写入，待回执排空后再补写结场，不漏记也不重复', async () => {
  const journal = await open()
  try {
    // Queue every read in the same turn, before the first Worker response.
    const reads = Array.from({ length: capacity }, () =>
      journal.lookup('a'.repeat(32)),
    )
    await expect(journal.history(filters)).rejects.toMatchObject({
      code: 'capacity',
    })
    expect(journal.writable).toBe(false)
    expect(await journal.save([change('empty')])).toBe(false)
    await Promise.all(reads)
    expect(journal.health).toMatchObject({ pendingWrites: 1, dropped: 0 })
    await journal.retry()
    expect(journal.health).toMatchObject({
      storageWritable: true,
      pendingWrites: 0,
    })
    expect((await journal.history(filters)).events.map(e => e.kind)).toEqual([
      'created',
      'empty',
    ])
  } finally {
    await journal.close()
  }
})

it('记录线程在读写回执前退出，读请求明确失败，写请求进入未保存数，关停后不再接单', async () => {
  const journal = await open()
  // Hold the two messages before dispatch so termination always wins the race.
  const post = vi
    .spyOn(Worker.prototype, 'postMessage')
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {})
  const read = expect(journal.history(filters)).rejects.toMatchObject({
    code: 'worker',
  })
  const saved = journal.save([change('joined')])
  const worker = post.mock.contexts[0] as Worker
  post.mockRestore()
  await worker.terminate()
  await read
  expect(await saved).toBe(false)
  await expect(journal.history(filters)).rejects.toMatchObject({
    code: 'worker',
  })
  expect(journal.health).toMatchObject({
    storageWorkerAlive: false,
    storageWritable: false,
    pendingWrites: 1,
  })
  await expect(journal.close()).rejects.toMatchObject({ code: 'unsaved' })
  await expect(journal.save([change('empty')])).rejects.toMatchObject({
    code: 'closing',
  })
  expect(journal.health.pendingWrites).toBe(1)
  expect(
    vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(line)),
  ).toMatchObject([
    { event: 'storage.worker_exited', pendingWrites: 1 },
    { event: 'storage.unsaved', pendingWrites: 1 },
  ])
})
