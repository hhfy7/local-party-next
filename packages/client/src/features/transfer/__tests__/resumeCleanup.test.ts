import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as store from '../resumeStore'
import { forgetResumes, startResumeCleanup } from '../resumeCleanup'

const saved: store.ResumeRecord = {
  id: 'a'.repeat(32),
  transferId: 'old',
  instanceId: 'screening',
  sender: 'host',
  receiver: 'guest',
  revision: 7,
  bytes: 1024,
  size: 8192,
  disk: true,
  sha256: 'a'.repeat(64),
  expiresAt: store.RESUME_TTL,
}

let stop: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  vi.spyOn(store, 'supportsResume').mockReturnValue(true)
  vi.spyOn(store, 'observeOtherTabs').mockReturnValue(vi.fn())
  vi.spyOn(store, 'segmentOwners').mockResolvedValue([])
  vi.spyOn(store, 'listResumes').mockResolvedValue([saved])
  vi.spyOn(store, 'findResume').mockResolvedValue(saved)
  vi.spyOn(store, 'lockResume').mockResolvedValue(vi.fn())
  vi.spyOn(store, 'revokeResume').mockResolvedValue()
  vi.spyOn(store, 'eraseResume').mockResolvedValue()
})
afterEach(() => {
  stop?.()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('提前清理重试只撤销当次断点，不能抹掉同一场次的新进度', async () => {
  stop = startResumeCleanup()
  await vi.advanceTimersByTimeAsync(0)
  vi.mocked(store.lockResume).mockResolvedValueOnce(null)
  forgetResumes(saved.instanceId, saved.receiver)
  await vi.advanceTimersByTimeAsync(1)
  expect(store.lockResume).toHaveBeenCalledOnce()
  const fresh = {
    ...saved,
    bytes: 2048,
    expiresAt: Date.now() + store.RESUME_TTL,
    transferId: 'next',
  }
  vi.mocked(store.listResumes).mockResolvedValue([fresh])
  vi.mocked(store.findResume).mockResolvedValue(fresh)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(store.revokeResume).not.toHaveBeenCalled()
  expect(store.eraseResume).not.toHaveBeenCalled()
})

it('枚举时已过期，拿到锁时另一页已有新进度，只在新期限清理', async () => {
  vi.advanceTimersByTime(store.RESUME_TTL)
  const fresh = {
    ...saved,
    transferId: 'new',
    bytes: 2048,
    expiresAt: Date.now() + store.RESUME_TTL,
  }
  vi.mocked(store.listResumes)
    .mockResolvedValueOnce([saved])
    .mockResolvedValue([fresh])
  vi.mocked(store.findResume).mockResolvedValue(fresh)
  stop = startResumeCleanup()
  await vi.advanceTimersByTimeAsync(store.RESUME_TTL - 1)
  expect(store.eraseResume).not.toHaveBeenCalled()
  expect(store.revokeResume).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(store.eraseResume).toHaveBeenCalledExactlyOnceWith(fresh)
})

it('提前清理的首次枚举失败，重试沿用原场次和换片边界', async () => {
  stop = startResumeCleanup()
  await vi.advanceTimersByTimeAsync(0)
  vi.mocked(store.listResumes)
    .mockRejectedValueOnce(new Error('busy'))
    .mockResolvedValue([
      saved,
      { ...saved, revision: 8 },
      { ...saved, instanceId: 'another' },
    ])
  forgetResumes(saved.instanceId, saved.receiver, 8)
  await vi.advanceTimersByTimeAsync(59_999)
  expect(store.revokeResume).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(store.revokeResume).toHaveBeenCalledExactlyOnceWith(saved)
})

it('OPFS 暂时不可访问时仍回收孤立的 IndexedDB 分块，并重查磁盘', async () => {
  const orphan = 'b'.repeat(32)
  vi.mocked(store.segmentOwners).mockResolvedValueOnce([saved.id, orphan])
  const erase = vi.spyOn(store, 'eraseOrphanSegments').mockResolvedValue()
  const open = vi
    .spyOn(store, 'diskDirectory')
    .mockRejectedValue(new DOMException('busy', 'SecurityError'))
  vi.stubGlobal('navigator', {
    storage: { getDirectory: vi.fn() },
    locks: {
      request: (
        _name: string,
        _options: unknown,
        run: (lock: object) => Promise<boolean>,
      ) => run({}),
    },
  })
  try {
    stop = startResumeCleanup()
    await vi.advanceTimersByTimeAsync(0)
    expect(erase).toHaveBeenCalledExactlyOnceWith(orphan)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(open).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})
