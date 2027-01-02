// @vitest-environment node
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { createSHA256, sha256 } from 'hash-wasm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { indexedSink, listIndexedTransfers } from '../indexedSink'
import { resumeSink } from '../resumeSink'
import * as disk from '../resumeDisk'
import * as store from '../resumeStore'
import {
  clearTemporaryStorage,
  inspectTemporaryStorage,
} from '../temporaryFiles'

// Use clonable Blob objects and actual Web Locks. Only the database is in memory.
const factory = new IDBFactory()
beforeEach(() => {
  vi.stubGlobal('indexedDB', factory)
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const record of await store.listResumes())
    await store.eraseResume(record)
  vi.unstubAllGlobals()
})

const source = Uint8Array.from({ length: 3077 }, (_, i) => i % 251)
async function movie() {
  return {
    name: '片段.mp4',
    type: 'video/mp4',
    size: source.length,
    sha256: await sha256(source),
  }
}
async function partial(letter: string) {
  const record: store.ResumeRecord = {
    receiver: letter,
    sender: 'host',
    instanceId: 'room',
    revision: 3,
    transferId: 'first',
    id: letter.repeat(32),
    size: source.length,
    sha256: await sha256(source),
    bytes: 1024,
    expiresAt: Date.now() + store.RESUME_TTL,
    disk: false,
  }
  const data = source.slice(0, 1024)
  await store.saveResume(
    record,
    { offset: 0, size: data.length, digest: await sha256(data) },
    new Blob([data]),
  )
  return record
}

it.each(['摘要不符', '缺块', '长度不足', '偏移不连续'])(
  '续传第二段%s时仅复用完整前缀，重写后成片与整片摘要都正确',
  async fault => {
    const first = await partial('a')
    const previous = { ...first, bytes: 2048 }
    await store.saveResume(
      previous,
      {
        offset: fault === '偏移不连续' ? 2048 : 1024,
        size: 1024,
        digest: await sha256(source.slice(0, 2048)),
      },
      fault === '缺块'
        ? undefined
        : new Blob([
            fault === '摘要不符'
              ? new Uint8Array(1024)
              : source.slice(1024, fault === '长度不足' ? 2047 : 2048),
          ]),
    )
    const hash = await createSHA256()
    const sink = await resumeSink(
      {
        scope: first,
        transferId: 'second',
        decision: { ...previous, action: 'continue' },
      },
      await movie(),
      'f'.repeat(32),
      hash,
    )
    try {
      expect(sink.offset).toBe(1024)
      expect(await store.findResume(first)).toMatchObject({
        bytes: 1024,
        transferId: 'second',
      })
      expect(await store.block(first.id, 1024)).toBeUndefined()
      expect(await store.segments(first.id)).toHaveLength(1)
      expect(await sink.append(source.slice(1024).buffer)).toBe(
        source.length - 1024,
      )
      expect(hash.digest()).toBe(first.sha256)
      const file = await sink.finish()
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(source)
    } finally {
      await sink.dispose(true)
    }
    expect(await store.findResume(first)).toBeUndefined()
    expect(await store.segmentOwners('blocks')).toEqual([])
    expect(await store.segmentOwners('segments')).toEqual([])
  },
)

it('试写提交后清理失败只留下可回收的孤立块，不生成续传进度', async () => {
  const id = 'd'.repeat(32)
  const failure = new DOMException('interrupted', 'AbortError')
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => {
    throw failure
  })
  await expect(store.probeBlocks(id)).rejects.toBe(failure)
  expect(await store.listResumes()).toEqual([])
  expect(await store.segmentOwners('blocks')).toEqual([id])
  await store.eraseOrphanSegments(id)
  await store.probeBlocks(id)
  expect(await store.blocks(id)).toEqual([])
})

it('事务中途发生分段冲突时，数据块和进度一起回滚，不能误报可续传', async () => {
  const first = await partial('b')
  const part = { offset: 1024, size: 1024, digest: 'old' }
  await store.saveResume(first, part)
  const next = { ...first, bytes: 2048 }
  await expect(
    store.saveResume(
      next,
      { ...part, digest: 'new' },
      new Blob([source.slice(1024, 2048)]),
    ),
  ).rejects.toMatchObject({ name: 'ConstraintError' })
  expect(await store.findResume(first)).toEqual(first)
  expect(await store.block(first.id, 1024)).toBeUndefined()
  expect((await store.segments(first.id))[1]).toEqual(part)
})

it('确认清理后跨页续传、变更和新增的文件保留，只有未变的空闲文件按实际字节释放', async () => {
  const first = await partial('a'),
    second = await partial('b'),
    third = await partial('c')
  const seen = await inspectTemporaryStorage()
  expect(seen).toMatchObject({
    total: 3072,
    reclaimable: 3072,
    incomplete: false,
  })
  const fourth = await partial('d')
  await store.saveResume({ ...first, transferId: 'next' })
  expect(await store.discardResume(first)).toBe(false)
  const release = await store.lockResume(second)
  try {
    expect(await inspectTemporaryStorage()).toMatchObject({
      total: 4096,
      reclaimable: 3072,
    })
    expect(await store.discardResume(second)).toBe(false)
    expect(await clearTemporaryStorage(seen)).toEqual({
      removed: 1024,
      skipped: 2,
      failed: 0,
    })
    expect(await store.findResume(third)).toBeUndefined()
    expect(await store.segmentOwners('blocks')).toEqual([
      first.id,
      second.id,
      fourth.id,
    ])
  } finally {
    release?.()
  }
  await navigator.locks.request(store.resumeLockName(second), () => {})
  expect(await store.discardResume(second)).toBe(true)
  expect(await store.segmentOwners('segments')).toEqual([first.id, fourth.id])
})

it('慢速小块先暂存，满一秒和尾包才确认写入量，探测字节不混入成片', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const id = 'e'.repeat(32)
  const sink = await indexedSink(await movie(), id)
  try {
    expect(await listIndexedTransfers()).toContain('local-party-incoming-' + id)
    expect((await inspectTemporaryStorage()).incomplete).toBe(true)
    clock.mockReturnValue(999)
    expect(await sink.append(source.slice(0, 10).buffer)).toBe(0)
    clock.mockReturnValue(1000)
    expect(await sink.append(source.slice(10, 20).buffer)).toBe(20)
    expect(await sink.append(source.slice(20).buffer)).toBe(source.length - 20)
    expect(new Uint8Array(await (await sink.finish()).arrayBuffer())).toEqual(
      source,
    )
  } finally {
    await sink.dispose()
  }
  await vi.waitFor(async () => expect(await listIndexedTransfers()).toEqual([]))
})

it('浏览器不能枚举数据库时仍能找到和清除临时传输，不动其他本地记录', async () => {
  const id = 'b'.repeat(32)
  const name = 'local-party-incoming-' + id
  const unrelated = 'local-party-incoming-old'
  const storage = {
    [unrelated]: 'keep',
    setItem(key: string, value: string) {
      Reflect.set(this, key, value)
    },
    removeItem(key: string) {
      Reflect.deleteProperty(this, key)
    },
  }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('indexedDB', {
    open: factory.open.bind(factory),
    deleteDatabase: factory.deleteDatabase.bind(factory),
  })
  const sink = await indexedSink(await movie(), id)
  try {
    expect(await listIndexedTransfers()).toEqual([name])
    expect((await inspectTemporaryStorage()).incomplete).toBe(true)
  } finally {
    await sink.dispose()
  }
  await vi.waitFor(async () => {
    expect(await listIndexedTransfers()).toEqual([])
    expect(await factory.databases()).not.toContainEqual(
      expect.objectContaining({ name }),
    )
  })
  expect(storage[unrelated]).toBe('keep')
})

it('中断只保留已提交的整段，重新接收前必须确认，旧邀请不能删除新接管的进度', async () => {
  const scope = {
    receiver: 'new',
    sender: 'host',
    revision: 2,
    instanceId: 'room',
  }
  const info = await movie()
  const id = 'f'.repeat(32)
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const first = await resumeSink(
    { scope, transferId: 'initial' },
    info,
    id,
    await createSHA256(),
  )
  try {
    clock.mockReturnValue(1000)
    expect(await first.append(source.slice(0, 1031).buffer)).toBe(1024)
    expect(await first.append(source.slice(1031, 1050).buffer)).toBe(0)
  } finally {
    await first.dispose(true)
  }
  const record = await store.findResume(scope)
  expect(record).toMatchObject({ id, transferId: 'initial', bytes: 1024 })
  expect((await store.block(id, 0))?.size).toBe(1024)
  const version = { id, transferId: 'initial', bytes: 1024 }
  const next = { scope, transferId: 'next' }
  await expect(
    resumeSink(next, info, 'e'.repeat(32), await createSHA256()),
  ).rejects.toThrow('请确认是否继续')
  const newSink = await resumeSink(
    { ...next, decision: { ...version, action: 'continue' } },
    info,
    'e'.repeat(32),
    await createSHA256(),
  )
  try {
    expect(newSink.offset).toBe(1024)
    expect(await store.discardResume(record!)).toBe(false)
  } finally {
    await newSink.dispose(true)
  }
  await expect(
    resumeSink(
      {
        ...next,
        transferId: 'other',
        decision: { ...version, action: 'restart' },
      },
      info,
      'e'.repeat(32),
      await createSHA256(),
    ),
  ).rejects.toThrow('暂存已失效')
  expect(await store.findResume(scope)).toMatchObject({
    id,
    bytes: 1024,
    transferId: 'next',
  })
})

function storageDirectory() {
  const getFile = vi.fn(async () => new File([source], 'disk'))
  const getFileHandle = vi.fn(async () => ({ getFile }))
  const removeEntry = vi.fn(async () => {})
  const directory = { getFileHandle, removeEntry, values: () => [] }
  vi.stubGlobal('navigator', {
    locks: navigator.locks,
    storage: {
      getDirectory: async () => ({ getDirectoryHandle: async () => directory }),
    },
  })
  return { getFile, getFileHandle, removeEntry }
}

it('确认从头接收后替换旧断点，播放期间仍持锁，释放后只清理自己的磁盘文件与索引', async () => {
  const old = await partial('a')
  const { getFileHandle, removeEntry } = storageDirectory()
  const id = 'f'.repeat(32)
  const info = await movie()
  const written: number[] = []
  const write = vi.fn(async (bytes: Uint8Array, offset: number) => {
    expect(offset).toBe(written.length)
    written.push(...bytes)
  })
  const close = vi.fn(async () => {})
  vi.spyOn(disk, 'openDisk').mockResolvedValue({ write, close })
  const scope = {
    receiver: old.receiver,
    sender: old.sender,
    instanceId: old.instanceId,
    revision: old.revision,
  }
  const request = { scope, transferId: 'new' }
  const sink = await resumeSink(
    { ...request, decision: { ...old, action: 'restart' } },
    info,
    id,
    await createSHA256(),
  )
  try {
    expect(getFileHandle).toHaveBeenCalledWith('resume-' + id, { create: true })
    expect(await store.blocks(old.id)).toHaveLength(0)
    expect(await store.findResume(scope)).toMatchObject({
      id,
      bytes: 0,
      disk: true,
    })
    expect(await sink.append(source.buffer.slice(0))).toBe(source.length)
    expect(new Uint8Array(await (await sink.finish()).arrayBuffer())).toEqual(
      source,
    )
    expect(Uint8Array.from(written)).toEqual(source)
    expect(await store.blocks(id)).toHaveLength(0)
    expect(await inspectTemporaryStorage()).toMatchObject({
      total: source.length,
      reclaimable: 0,
    })
    await expect(
      resumeSink(request, info, 'd'.repeat(32), await createSHA256()),
    ).rejects.toThrow('另一页面')
    expect(removeEntry).not.toHaveBeenCalled()
  } finally {
    await sink.dispose()
    await sink.dispose()
  }
  expect(removeEntry).toHaveBeenCalledExactlyOnceWith('resume-' + id)
  expect(await store.findResume(scope)).toBeUndefined()
  expect(await store.segments(id)).toHaveLength(0)
})

it.each(['NotSupportedError', 'QuotaExceededError'])(
  '新磁盘写入器打开报 %s 时清理试写残留，只有接口不可用才回退到分块',
  async problem => {
    const { removeEntry } = storageDirectory()
    vi.spyOn(disk, 'openDisk').mockRejectedValue(
      new DOMException('failed', problem),
    )
    const scope = {
      receiver: 'new',
      sender: 'host',
      instanceId: 'room',
      revision: 2,
    }
    const id = 'c'.repeat(32)
    const start = resumeSink(
      { scope, transferId: 'new' },
      await movie(),
      id,
      await createSHA256(),
    )
    if (problem === 'QuotaExceededError') {
      await expect(start).rejects.toMatchObject({ name: problem })
      expect(await store.findResume(scope)).toBeUndefined()
    } else {
      const sink = await start
      try {
        expect(await store.findResume(scope)).toMatchObject({
          id,
          disk: false,
          bytes: 0,
        })
        await sink.append(source.slice().buffer)
        expect(
          new Uint8Array(await (await sink.finish()).arrayBuffer()),
        ).toEqual(source)
      } finally {
        await sink.dispose()
      }
    }
    expect(removeEntry).toHaveBeenCalledExactlyOnceWith('resume-' + id)
    expect(await store.blocks(id)).toEqual([])
  },
)

it('磁盘文件缩水或消失不再提供续传，拒绝读取不能误报丢失，删除失败保留失效索引供回收', async () => {
  const { getFile, removeEntry } = storageDirectory()
  const record = { ...(await partial('b')), disk: true }
  await store.saveResume(record)
  expect(await store.hasResumeData(record)).toBe(true)
  getFile.mockResolvedValueOnce(new File([source.slice(0, 1023)], 'short'))
  expect(await store.hasResumeData(record)).toBe(false)
  const missing = new DOMException('gone', 'NotFoundError')
  const denied = new DOMException('denied', 'NotAllowedError')
  getFile.mockRejectedValueOnce(missing).mockRejectedValueOnce(denied)
  expect(await store.hasResumeData(record)).toBe(false)
  await expect(store.hasResumeData(record)).rejects.toBe(denied)
  removeEntry.mockRejectedValueOnce(denied).mockRejectedValueOnce(missing)
  await expect(store.discardResume(record)).rejects.toBe(denied)
  expect(await store.findResume(record)).toMatchObject({
    id: record.id,
    expiresAt: 0,
  })
  expect(await store.discardResume(record)).toBe(true)
  expect(await store.findResume(record)).toBeUndefined()
  expect(await store.segments(record.id)).toEqual([])
})

it('多批分块按文件列举一次，回收一份孤立内容不影响其他文件', async () => {
  const a = await partial('a')
  const b = await partial('b')
  await store.saveResume(
    { ...a, bytes: 2048 },
    { offset: 1024, size: 1024, digest: 'next' },
    new Blob([source.slice(1024, 2048)]),
  )
  await store.saveResume({ ...a, id: 'e'.repeat(32), bytes: 0 })
  expect(await store.segmentOwners('blocks')).toEqual([a.id, b.id])
  expect(await store.segmentOwners('segments')).toEqual([a.id, b.id])
  await store.eraseOrphanSegments(a.id)
  expect(await store.segmentOwners('blocks')).toEqual([b.id])
  expect(await store.segmentOwners('segments')).toEqual([b.id])
  expect(await store.hasResumeData(b)).toBe(true)
})

it('浏览器清理或升级数据库时释放旧连接，打开失败不缓存错误，恢复后能重新保存断点', async () => {
  const name = 'local-party-resume'
  const complete = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  expect(await store.canOpenResumeStore()).toBe(true)
  const upgrade = await complete(factory.open(name, 2))
  upgrade.close()
  try {
    expect(await store.canOpenResumeStore()).toBe(false)
    await expect(store.listResumes()).rejects.toMatchObject({
      name: 'VersionError',
    })
  } finally {
    await complete(factory.deleteDatabase(name))
  }
  expect(await store.canOpenResumeStore()).toBe(true)
  const saved = await partial('c')
  expect(await store.findResume(saved)).toEqual(saved)
  expect(await store.hasResumeData(saved)).toBe(true)
})
