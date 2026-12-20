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
