import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSHA256, sha256 } from 'hash-wasm'
import * as store from '../resumeStore'
import * as disk from '../resumeDisk'
import { resumeSink, ResumeUnavailable } from '../resumeSink'
import {
  canResume,
  matchesResume,
  RESUME_TTL,
  type ResumeRecord,
} from '../resumeStore'
import { frame, payload, readOffset } from '../resumeProtocol'
import { FileSender } from '../FileSender'
import { TransferActivity, TransferSamples } from '../transferSamples'

const GiB = 1024 ** 3
const record: ResumeRecord = {
  id: 'a'.repeat(32),
  instanceId: 'screening',
  revision: 4,
  transferId: 'previous',
  sender: 'host',
  receiver: 'guest',
  size: 8 * GiB,
  sha256: 'b'.repeat(64),
  disk: true,
  bytes: 5 * GiB,
  expiresAt: 100 + RESUME_TTL,
}

describe('续传记录', () => {
  it('中断后保留 30 分钟，到期立即拒绝，已完成、空记录与不完整边界不能续传', () => {
    const end = 100 + 30 * 60_000
    expect(canResume(record, end - 1)).toBe(true)
    expect(canResume(record, end)).toBe(false)
    for (const bytes of [0, -1024, 1025, record.size, record.size + 1024, NaN])
      expect(canResume({ ...record, bytes }, 100)).toBe(false)
  })
  it('必须同时匹配场次、双方稳定身份、版本和文件内容，与旧传输编号无关', () => {
    const current = { ...record, transferId: 'new' }
    expect(matchesResume(record, current, current)).toBe(true)
    for (const change of [
      { instanceId: 'another' },
      { sender: 'another' },
      { receiver: 'another' },
      { revision: 5 },
      { size: 7 * GiB },
      { sha256: 'c'.repeat(64) },
    ]) {
      const other = { ...current, ...change }
      expect(matchesResume(record, other, other)).toBe(false)
    }
  })
})

describe('取消时断点索引与内容都不可写', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('丢弃断点时索引突然不可读，失败后释放断点锁和共享锁，允许再次接收', async () => {
    const held = new Set<string>()
    const request = async (
      name: string,
      _options: unknown,
      callback: (lock: object | null) => Promise<void>,
    ) => {
      if (held.has(name)) return callback(null)
      held.add(name)
      try {
        await callback({})
      } finally {
        held.delete(name)
      }
    }
    vi.stubGlobal('navigator', { locks: { request } })
    const denied = new DOMException('无法读取', 'SecurityError')
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw denied
      },
    })
    await expect(store.discardResume(record)).rejects.toBe(denied)
    expect(held.size).toBe(0)
    const release = await store.lockResume(record)
    expect(release).toBeTypeOf('function')
    release?.()
  })

  async function cancel() {
    const denied = new DOMException('访问被拒绝', 'SecurityError')
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw denied
      },
    })
    const saved = {
      ...record,
      id: 'c'.repeat(32),
      disk: false,
      expiresAt: Date.now() + RESUME_TTL,
    }
    vi.resetModules()
    const page = await import('../resumeStore')
    expect(page.canResume(saved)).toBe(true)
    await expect(page.revokeResume(saved)).rejects.toBe(denied)
    expect(page.canResume(saved)).toBe(false)
    return saved
  }

  it('取消过的断点在新页面仍被拒绝，同片重新接收产生的新断点可用', async () => {
    const saved = await cancel()
    vi.resetModules()
    const next = await import('../resumeStore')
    expect(next.canResume(saved)).toBe(false)
    expect(
      next.canResume({ ...saved, id: 'd'.repeat(32), transferId: 'next' }),
    ).toBe(true)
  })

  it('本地标记也无法保存时，至少本页不允许重新使用已取消的断点', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('存储已满', 'QuotaExceededError')
    })
    await cancel()
  })
})

describe('直连协商与续传分片', () => {
  it('只认十进制、对齐、未越界的握手位置，支持 4 GiB 以上的偏移', () => {
    for (const n of [0, 1024, 5 * GiB])
      expect(readOffset('ready:' + n, record.size)).toBe(n)
    for (const data of [
      'ready',
      'ready:',
      'ready:12',
      'ready:1e3',
      'ready:01024',
      'ready:-1024',
      'ready:1024 ',
      'ready:' + record.size,
      'ready:' + (record.size + 1024),
      new ArrayBuffer(8),
    ])
      expect(readOffset(data, record.size)).toBeUndefined()
  })
  it('拒绝重复、空分片、间隙和 32 位截断，正确分片原样写入', () => {
    const data = Uint8Array.of(1, 2, 3).buffer
    const offset = 5 * GiB
    const packet = frame(offset, data)
    expect(payload(packet, offset)).toEqual(data)
    for (const position of [offset + 3, offset - 3, GiB])
      expect(payload(packet, position)).toBeUndefined()
    for (const bad of [new ArrayBuffer(8), 'text', data])
      expect(payload(bad, 0)).toBeUndefined()
  })
  it('从断点开始读取，头部计入通道上限，首片标记只发一次，ACK 按绝对偏移验证', async () => {
    const channel = { send: vi.fn(), bufferedAmount: 0 }
    const mark = vi.fn()
    const data = new Uint8Array(1030)
    data.set([10, 20, 30, 40, 50, 60], 1024)
    const sender = new FileSender(
      new File([data], 'sample'),
      channel as unknown as RTCDataChannel,
      12,
      vi.fn(),
      mark,
      1024,
    )
    expect(sender.bytesAcknowledged).toBe(1024)
    sender.start()
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    expect(mark).toHaveBeenCalledOnce()
    expect(channel.send).toHaveBeenCalledTimes(2)
    expect(channel.send).toHaveBeenNthCalledWith(
      1,
      frame(1024, data.slice(1024, 1028).buffer),
    )
    expect(channel.send).toHaveBeenNthCalledWith(
      2,
      frame(1028, data.slice(1028).buffer),
    )
    expect(sender.acknowledge(1024)).toBe(false)
    expect(sender.acknowledge(1031)).toBe(false)
    expect(sender.acknowledge(1030)).toBe(true)
    sender.stop()
  })
  it('速度和区间统计只包含本次新增的内容', () => {
    vi.useFakeTimers()
    try {
      const stream = {
        activity: new TransferActivity(),
        bytesQueued: record.bytes,
        bytesAcknowledged: record.bytes,
      }
      const samples = new TransferSamples(stream)
      vi.advanceTimersByTime(1000)
      stream.bytesQueued += 1024
      stream.bytesAcknowledged += 1024
      samples.progress()
      expect(samples.speed).toBe(1024)
      samples.sample()
      expect(samples.details).toContain('新增确认 1 KB（1 KB/s）')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('接收端重读已提交的分段', () => {
  afterEach(() => vi.restoreAllMocks())

  async function fixture(onDisk = false) {
    const bytes = new Uint8Array(3077)
    bytes.fill(1, 0, 1024)
    bytes.fill(2, 1024, 2048)
    bytes.fill(3, 2048)
    const file = {
      name: 'movie.mp4',
      type: 'video/mp4',
      size: bytes.length,
      sha256: await sha256(bytes),
    }
    const previous = {
      ...record,
      disk: onDisk,
      bytes: 2048,
      size: file.size,
      sha256: file.sha256,
      expiresAt: Date.now() + RESUME_TTL,
    }
    const request = {
      scope: previous,
      transferId: 'new',
      decision: { ...previous, action: 'continue' as const },
      onVerified: vi.fn(),
    }
    const unlock = vi.fn()
    vi.spyOn(store, 'lockResume').mockResolvedValue(unlock)
    vi.spyOn(store, 'findResume').mockResolvedValue(previous)
    vi.spyOn(store, 'segments').mockResolvedValue([
      { offset: 0, size: 1024, digest: await sha256(bytes.slice(0, 1024)) },
      { offset: 1024, size: 1024, digest: await sha256(bytes.slice(0, 2048)) },
    ])
    if (onDisk) {
      vi.spyOn(store, 'diskFile').mockResolvedValue({
        getFile: async () => ({
          slice(start: number, end: number) {
            const data = bytes.slice(start, end)
            return { size: data.length, arrayBuffer: async () => data.buffer }
          },
        }),
      } as unknown as FileSystemFileHandle)
    }
    const erase = vi.spyOn(store, 'eraseResume').mockResolvedValue(undefined)
    return { bytes, file, request, unlock, erase }
  }

  it.each([{ transferId: 'another' }, { bytes: 3072 }])(
    '确认从头接收前暂存版本变化 %j，旧确认不得删除其他页面的进度',
    async change => {
      const { file, request, unlock, erase } = await fixture()
      vi.mocked(store.findResume).mockResolvedValue({
        ...request.scope,
        ...change,
      })
      const revoke = vi
        .spyOn(store, 'revokeResume')
        .mockRejectedValue(new Error('旧确认试图删除其他页面的进度'))
      const restart = {
        ...request,
        decision: { ...request.decision, action: 'restart' as const },
      }
      await expect(
        resumeSink(restart, file, 'new-file', await createSHA256()),
      ).rejects.toThrow(ResumeUnavailable)
      expect(revoke).not.toHaveBeenCalled()
      expect(erase).not.toHaveBeenCalled()
      expect(unlock).toHaveBeenCalledOnce()
    },
  )

  it('确认继续后暂存文件被浏览器回收，清掉失效记录，明确要求从头接收', async () => {
    const { file, request, unlock, erase } = await fixture(true)
    vi.mocked(store.diskFile).mockRejectedValue(
      new DOMException('已回收', 'NotFoundError'),
    )
    await expect(
      resumeSink(request, file, 'new-file', await createSHA256()),
    ).rejects.toThrow('没有可复用的暂存')
    expect(request.onVerified).not.toHaveBeenCalled()
    expect(erase).toHaveBeenCalledExactlyOnceWith(request.scope)
    expect(erase).toHaveBeenCalledBefore(unlock)
    expect(unlock).toHaveBeenCalledOnce()
  })

  it('浏览器临时拒绝读取暂存，保留断点并释放写入锁供重试', async () => {
    const { file, request, unlock, erase } = await fixture(true)
    const denied = new DOMException('暂时不可用', 'SecurityError')
    vi.mocked(store.diskFile).mockRejectedValue(denied)
    const revoke = vi.spyOn(store, 'revokeResume').mockResolvedValue()
    await expect(
      resumeSink(request, file, 'new-file', await createSHA256()),
    ).rejects.toBe(denied)
    expect(erase).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    expect(unlock).toHaveBeenCalledOnce()
  })

  it('获取锁后发现此前未展示的可用暂存，保留原进度并请接收者选择', async () => {
    const { request, file, unlock, erase } = await fixture()
    vi.spyOn(store, 'hasResumeData').mockResolvedValue(true)
    const revoke = vi.spyOn(store, 'revokeResume').mockResolvedValue()
    const { scope, transferId } = request
    await expect(
      resumeSink({ scope, transferId }, file, 'new-file', await createSHA256()),
    ).rejects.toThrow('请确认是否继续')
    expect(erase).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    expect(unlock).toHaveBeenCalledOnce()
  })

  it('首段核验后到期，不读取下一段或推进校验进度', async () => {
    const { bytes, file, request, unlock } = await fixture()
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(request.scope.expiresAt - 1)
    request.onVerified.mockImplementation(() =>
      clock.mockReturnValue(request.scope.expiresAt),
    )
    const read = vi
      .spyOn(store, 'block')
      .mockImplementation(async (_, offset) => {
        const part = bytes.slice(offset, offset + 1024)
        return { size: 1024, arrayBuffer: async () => part.buffer } as Blob
      })
    await expect(
      resumeSink(request, file, 'new-file', await createSHA256()),
    ).rejects.toThrow('暂存')
    expect(read).toHaveBeenCalledOnce()
    expect(request.onVerified).toHaveBeenCalledExactlyOnceWith(50)
    expect(unlock).toHaveBeenCalledOnce()
  })

  it.each(['打开文件', '写入索引'])(
    '%s 期间到期，不交出写入器或允许续传',
    async stage => {
      const { file, request, unlock } = await fixture(true)
      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(request.scope.expiresAt - 1)
      const close = vi.fn(async () => {})
      vi.spyOn(disk, 'openDisk').mockImplementation(async () => {
        if (stage === '打开文件') clock.mockReturnValue(request.scope.expiresAt)
        return { write: vi.fn(), close }
      })
      const rewind = vi.spyOn(store, 'rewind').mockImplementation(async () => {
        clock.mockReturnValue(request.scope.expiresAt)
      })
      await expect(
        resumeSink(request, file, 'new-file', await createSHA256()),
      ).rejects.toThrow('暂存')
      expect(rewind).toHaveBeenCalledTimes(stage === '打开文件' ? 0 : 1)
      expect(close).toHaveBeenCalledBefore(unlock)
      expect(unlock).toHaveBeenCalledOnce()
    },
  )

  it('续传写入器就绪后更新索引失败，先关闭写入器再放开锁，保留原断点', async () => {
    const { file, request, unlock, erase } = await fixture(true)
    const close = vi.fn(async () => {})
    vi.spyOn(disk, 'openDisk').mockResolvedValue({ write: vi.fn(), close })
    vi.spyOn(store, 'rewind').mockRejectedValue(new Error('事务中止'))
    await expect(
      resumeSink(request, file, 'new-file', await createSHA256()),
    ).rejects.toThrow('事务中止')
    expect(close).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledBefore(unlock)
    expect(unlock).toHaveBeenCalledOnce()
    expect(erase).not.toHaveBeenCalled()
  })

  it('取消后即使写入器关闭失败，也要在释放锁前撤销续传资格', async () => {
    const { file, request, unlock } = await fixture(true)
    const close = vi.fn().mockRejectedValue(new Error('写入器关闭失败'))
    vi.spyOn(disk, 'openDisk').mockResolvedValue({ write: vi.fn(), close })
    vi.spyOn(store, 'rewind').mockResolvedValue()
    const revoke = vi.spyOn(store, 'revokeResume').mockResolvedValue()
    const sink = await resumeSink(
      request,
      file,
      'new-file',
      await createSHA256(),
    )
    await expect(sink.dispose(false)).rejects.toThrow('写入器关闭失败')
    expect(revoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ transferId: 'new', bytes: 2048 }),
    )
    expect(revoke).toHaveBeenCalledBefore(unlock)
  })

  it('改写索引时取消，撤销本次写入的新版本', async () => {
    const { file, request, unlock } = await fixture(true)
    const controller = new AbortController()
    vi.spyOn(disk, 'openDisk').mockResolvedValue({
      write: vi.fn(),
      close: vi.fn(),
    })
    vi.spyOn(store, 'rewind').mockImplementation(async record => {
      vi.mocked(store.findResume).mockResolvedValue(record)
      controller.abort('discard')
    })
    const revoke = vi.spyOn(store, 'revokeResume').mockResolvedValue()
    await expect(
      resumeSink(
        request,
        file,
        'new-file',
        await createSHA256(),
        controller.signal,
      ),
    ).rejects.toBe('discard')
    expect(revoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ transferId: 'new' }),
    )
    expect(revoke).toHaveBeenCalledBefore(unlock)
  })

  it('校验回退后从最后的好分段继续计算整片摘要，坏分段不进入最终文件', async () => {
    const { bytes, file, request, unlock, erase } = await fixture()
    vi.spyOn(store, 'block').mockImplementation(async (_, offset) => {
      const part = bytes.slice(offset, offset + 1024)
      if (offset) part[0] = 55
      return { size: 1024, arrayBuffer: async () => part.buffer } as Blob
    })
    const rewind = vi.spyOn(store, 'rewind').mockResolvedValue(undefined)
    const save = vi.spyOn(store, 'saveResume').mockResolvedValue(undefined)
    const hash = await createSHA256()
    const sink = await resumeSink(request, file, 'new-file', hash)
    expect(sink.offset).toBe(1024)
    expect(request.onVerified).toHaveBeenCalledExactlyOnceWith(50)
    expect(rewind).toHaveBeenCalledWith(
      expect.objectContaining({ bytes: 1024, transferId: 'new' }),
    )
    await sink.append(bytes.slice(1024).buffer)
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ bytes: file.size }),
      { offset: 1024, size: file.size - 1024, digest: file.sha256 },
      expect.any(Blob),
    )
    expect(hash.digest()).toBe(file.sha256)
    await sink.dispose()
    expect(erase).toHaveBeenCalledOnce()
    expect(unlock).toHaveBeenCalledOnce()
  })

  it.each(['discard', 'interrupted'])(
    '校验期间被打断时先处理保留策略再释放写入锁 %s',
    async reason => {
      const { file, request, unlock } = await fixture()
      const revoke = vi
        .spyOn(store, 'revokeResume')
        .mockResolvedValue(undefined)
      const controller = new AbortController()
      vi.spyOn(store, 'block').mockImplementation(async () => {
        controller.abort(reason)
        return undefined
      })
      await expect(
        resumeSink(
          request,
          file,
          'new-file',
          await createSHA256(),
          controller.signal,
        ),
      ).rejects.toBe(reason)
      expect(revoke).toHaveBeenCalledTimes(reason === 'discard' ? 1 : 0)
      expect(unlock).toHaveBeenCalledOnce()
    },
  )
})
