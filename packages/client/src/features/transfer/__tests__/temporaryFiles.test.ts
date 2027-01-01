// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as indexed from '../indexedSink'
import * as store from '../resumeStore'
import {
  clearTemporaryStorage,
  inspectTemporaryStorage,
} from '../temporaryFiles'

function record(room: string): store.ResumeRecord {
  return {
    id: room.repeat(32),
    instanceId: room,
    receiver: 'member',
    sender: 'host',
    revision: 1,
    bytes: 1024,
    size: 8192,
    disk: false,
    sha256: 'b'.repeat(64),
    transferId: 'original',
    expiresAt: Date.now() + store.RESUME_TTL,
  }
}

describe('本机临时存储', () => {
  const idle = record('a')
  const playing = record('b')
  const waiting = record('c')
  const locked = (entry: store.ResumeRecord) => ({
    name: store.resumeLockName(entry),
  })
  beforeEach(() => {
    vi.stubGlobal('navigator', {
      locks: {
        query: async () => ({
          held: [locked(playing)],
          pending: [locked(waiting)],
        }),
        request: async (
          name: string,
          _options: unknown,
          action: (lock: { name: string }) => Promise<boolean>,
        ) => action({ name }),
      },
    })
    vi.spyOn(indexed, 'listIndexedTransfers').mockResolvedValue([])
    vi.spyOn(store, 'listResumes').mockResolvedValue([idle, playing, waiting])
    vi.spyOn(store, 'blocks').mockResolvedValue([
      new Blob([new Uint8Array(1024)]),
    ])
    vi.spyOn(store, 'findResume').mockResolvedValue(idle)
    vi.spyOn(store, 'eraseResume').mockResolvedValue()
    vi.spyOn(store, 'notifyRemoved').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('跨场次统计，锁定、排队和确认后新增的记录均不清理', async () => {
    const usage = await inspectTemporaryStorage()
    expect(usage).toMatchObject({
      total: 3072,
      reclaimable: 1024,
      incomplete: false,
    })
    vi.mocked(store.listResumes).mockResolvedValue([
      idle,
      playing,
      waiting,
      record('d'),
    ])
    expect(await clearTemporaryStorage(usage)).toEqual({
      removed: 1024,
      skipped: 0,
      failed: 0,
    })
    expect(store.eraseResume).toHaveBeenCalledExactlyOnceWith(idle)
    expect(store.notifyRemoved).toHaveBeenCalledOnce()
  })

  it.each([
    { id: 'd'.repeat(32) },
    { transferId: 'changed' },
    { sender: 'other' },
    { disk: true },
    { expiresAt: 0 },
  ])('同大小的暂存变更后跳过 %o', async change => {
    const usage = await inspectTemporaryStorage()
    vi.mocked(store.findResume).mockResolvedValue({ ...idle, ...change })
    expect(await clearTemporaryStorage(usage)).toEqual({
      removed: 0,
      skipped: 1,
      failed: 0,
    })
    expect(store.eraseResume).not.toHaveBeenCalled()
  })

  it('清理前逐项复核磁盘文件，只删除未变化的，跳过同名替换、改写和已被回收的文件', async () => {
    const files = ['a', 'b', 'c', 'd', 'e'].map(key => ({
      kind: 'file',
      name: key.repeat(32),
      getFile: vi.fn().mockResolvedValue({ size: 1024, lastModified: 100 }),
      isSameEntry: vi.fn().mockResolvedValue(true),
    }))
    const removeEntry = vi.fn()
    const directory = {
      values: () => files.values(),
      getFileHandle: async (name: string) => {
        if (name === files[2]!.name)
          throw new DOMException('已回收', 'NotFoundError')
        if (name === files[3]!.name)
          throw new DOMException('拒绝访问', 'NotAllowedError')
        return files.find(file => file.name === name)
      },
      removeEntry,
    }
    Object.assign(navigator, { storage: { getDirectory: vi.fn() } })
    vi.spyOn(store, 'diskDirectory').mockResolvedValue(
      directory as unknown as FileSystemDirectoryHandle,
    )
    vi.mocked(store.listResumes).mockResolvedValue([])
    const usage = await inspectTemporaryStorage()
    expect(usage.reclaimable).toBe(5 * 1024)
    files[0]!.isSameEntry.mockResolvedValue(false)
    files[1]!.getFile.mockResolvedValue({ size: 1024, lastModified: 200 })
    expect(await clearTemporaryStorage(usage)).toEqual({
      removed: 1024,
      skipped: 3,
      failed: 1,
    })
    expect(removeEntry).toHaveBeenCalledExactlyOnceWith(files[4]!.name)
  })

  it('按实际分段大小统计，确认时再次核对，无法读出的部分明确标注', async () => {
    vi.mocked(store.blocks)
      .mockResolvedValueOnce([new Blob(['123']), new Blob(['45'])])
      .mockRejectedValueOnce(new Error('busy'))
    const usage = await inspectTemporaryStorage()
    expect(usage).toMatchObject({
      total: 1029,
      reclaimable: 5,
      incomplete: true,
    })
    expect(await clearTemporaryStorage(usage)).toEqual({
      removed: 0,
      skipped: 1,
      failed: 0,
    })
    expect(store.eraseResume).not.toHaveBeenCalled()
  })
})
