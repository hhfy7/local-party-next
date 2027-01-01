// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { createSHA256, sha256 } from 'hash-wasm'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { indexedSink, listIndexedTransfers } from '../indexedSink'
import { resumeSink } from '../resumeSink'
import * as store from '../resumeStore'
import {
  clearTemporaryStorage,
  inspectTemporaryStorage,
} from '../temporaryFiles'

// Use clonable Blob objects and actual Web Locks. Only the database is in memory.
beforeAll(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const record of await store.listResumes())
    await store.eraseResume(record)
})
afterAll(() => vi.unstubAllGlobals())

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

it('续传校验只保留连续正确的前缀，重写损坏段后文件和整片摘要都与原片一致', async () => {
  const first = await partial('a')
  const previous = { ...first, bytes: 2048 }
  await store.saveResume(
    previous,
    { offset: 1024, size: 1024, digest: await sha256(source.slice(0, 2048)) },
    new Blob([new Uint8Array(1024)]),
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
