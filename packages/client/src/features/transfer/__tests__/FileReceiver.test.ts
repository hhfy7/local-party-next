import { TransferSamples } from '../transferSamples'
import { assert, afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanTemporaryTransfers,
  FileReceiver,
  MEMORY_TRANSFER_LIMIT,
  RECEIVE_WINDOW,
  type ReceivedVideo,
} from '../FileReceiver'
import { sha256 } from 'hash-wasm'

describe('FileReceiver', () => {
  it('按实际字节校验完整视频并交付已验证身份', async () => {
    const bytes = Uint8Array.of(9, 8, 7)
    const receiver = await FileReceiver.open(
      {
        size: 3,
        type: 'video/mp4',
        name: '视频.mp4',
        sha256: await sha256(bytes),
      },
      'test',
    )
    expect(await receiver.append(bytes.slice(0, 1).buffer)).toBeUndefined()
    const received = await receiver.append(bytes.slice(1).buffer)
    expect(received?.file.name).toBe('视频.mp4')
    expect(received?.file.size).toBe(3)
    expect(received?.identity.fileHash).toBe(await sha256(bytes))
    await received?.release()
  })
  it('拒绝超出约定大小或校验结果不符的文件', async () => {
    const receiver = await FileReceiver.open(
      { size: 1, name: 'a', type: '', sha256: await sha256('a') },
      'test',
    )
    await expect(receiver.append(new ArrayBuffer(0))).rejects.toThrow('空分片')
    expect(receiver.bytesReceived).toBe(0)
    await expect(receiver.append(new ArrayBuffer(2))).rejects.toThrow(
      '文件大小',
    )
    await expect(receiver.append(new ArrayBuffer(1))).rejects.toThrow(
      '校验失败',
    )
    await receiver.dispose()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const large = {
  name: 'large.mp4',
  size: MEMORY_TRANSFER_LIMIT + 1,
  type: 'video/mp4',
  sha256: 'a'.repeat(64),
}
const id = 'a'.repeat(32)

function disk() {
  const abort = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  const write = vi.fn(async () => {})
  const release = vi.fn()
  const remove = vi.fn(async () => {})
  const directory = {
    getFileHandle: async () => ({
      createWritable: async () => ({ write, abort, close, truncate: vi.fn() }),
    }),
    removeEntry: remove,
  }
  const locks = {
    request: async (name: string, acquire: () => Promise<void>) => {
      await acquire()
      release(name)
    },
  }
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: async () => ({ getDirectoryHandle: async () => directory }),
    },
    locks,
  })
  return { write, abort, close, release, remove }
}

it('P1-06 128 MiB 所属内存，超过一字节在 OPFS 持锁，取消与重复释放只移除应用文件一次', async () => {
  const { abort, close, remove, release } = disk()
  const memory = await FileReceiver.open(
    { ...large, size: MEMORY_TRANSFER_LIMIT },
    id,
  )
  await memory.dispose()
  expect(remove).not.toHaveBeenCalled()
  const receiver = await FileReceiver.open(large, id)
  await receiver.append(Uint8Array.of(1, 2).buffer)
  expect(release).not.toHaveBeenCalled()
  await Promise.all([receiver.dispose(), receiver.dispose()])
  expect(abort).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledExactlyOnceWith(id)
  expect(release).toHaveBeenCalledExactlyOnceWith('local-party-transfer:' + id)
})

it('A4 OPFS 试写配额失败后不接受文件、释放临时文件与锁', async () => {
  const { write, abort, remove, release } = disk()
  write.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
  await expect(FileReceiver.open(large, id)).rejects.toThrow(
    'QuotaExceededError',
  )
  expect(abort).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledExactlyOnceWith(id)
  expect(release).toHaveBeenCalledOnce()
})

it('OPFS 试写通过后耗尽空间，不能确认未写入的分片，清理时释放文件与锁', async () => {
  const { write, abort, close, remove, release } = disk()
  vi.stubGlobal('showSaveFilePicker', vi.fn())
  const receiver = await FileReceiver.open(large, id)
  await receiver.append(new ArrayBuffer(1))
  const written = vi.fn()
  const fail = vi.fn()
  write.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
  receiver.enqueue(new ArrayBuffer(2), vi.fn(), written, fail)
  await receiver.whenIdle
  expect(fail).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/QuotaExceededError.*选择保存位置/),
    'quota',
  )
  expect(written).not.toHaveBeenCalled()
  expect(receiver.bytesReceived).toBe(1)
  await receiver.dispose()
  expect(abort).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledExactlyOnceWith(id)
  expect(release).toHaveBeenCalledOnce()
})

it.each(['写入失败', '关闭失败', '回读失败', '回读短缺'] as const)(
  '目标文件%s，不能交付给播放器',
  async problem => {
    const close = vi.fn(async () => {})
    const abort = vi.fn(async () => {})
    if (problem === '关闭失败')
      close.mockRejectedValueOnce(
        new DOMException('failed', 'NotReadableError'),
      )
    const getFile = vi.fn(async () => new File(['1'], 'target.mp4'))
    if (problem === '回读失败')
      getFile.mockRejectedValueOnce(
        new DOMException('Denied', 'NotAllowedError'),
      )
    const write = vi.fn()
    const handle = {
      getFile,
      createWritable: async () => ({
        write,
        truncate: vi.fn(),
        close,
        abort,
      }),
    } as unknown as FileSystemFileHandle
    const receiver = await FileReceiver.open(
      { ...large, size: 2, sha256: await sha256('12') },
      id,
      handle,
    )
    if (problem === '写入失败')
      write.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    await expect(receiver.append(Uint8Array.of(49, 50).buffer)).rejects.toThrow(
      {
        写入失败: /保存位置.*权限/,
        关闭失败: /保存.*NotReadableError.*更换/,
        回读失败: /可能已保存.*无法确认.*检查/,
        回读短缺: /写入不完整/,
      }[problem],
    )
    expect(receiver.committing).toBe(false)
    await receiver.dispose()
    expect(close).toHaveBeenCalledTimes(problem === '写入失败' ? 0 : 1)
    expect(getFile).toHaveBeenCalledTimes(problem.startsWith('回读') ? 1 : 0)
    expect(abort).toHaveBeenCalledTimes(problem.startsWith('回读') ? 0 : 1)
  },
)

it('A4 拒绝不可用的临时存储，允许用户换设备', async () => {
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('indexedDB', undefined)
  await expect(FileReceiver.open(large, id)).rejects.toThrow('不支持大文件暂存')
})

it('P1-06 进入房间仅回收本应用的无锁临时文件和传输数据库', async () => {
  const remove = vi.fn(async () => {})
  const discard = vi.fn(() => ({}))
  const busy = 'b'.repeat(32)
  const directory = {
    values: () =>
      [id, busy, 'chosen.mp4'].map(name => ({ kind: 'file', name })),
    removeEntry: remove,
  }
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: async () => ({ getDirectoryHandle: async () => directory }),
    },
    locks: {
      request: async (
        name: string,
        _options: unknown,
        fn: (lock: object | null) => Promise<void>,
      ) => fn(name.endsWith(busy) ? null : {}),
    },
  })
  const db = 'local-party-incoming-' + id
  vi.stubGlobal('indexedDB', {
    databases: async () =>
      [db, 'local-party-incoming-old', 'user'].map(name => ({ name })),
    deleteDatabase: discard,
  })
  await cleanTemporaryTransfers()
  expect(remove).toHaveBeenCalledExactlyOnceWith(id)
  expect(discard).toHaveBeenCalledExactlyOnceWith(db)
})

it('A4 仅回报实际写入，累计字节与 150 ms 两条触发路径不重复确认', async () => {
  vi.useFakeTimers()
  const receiver = await FileReceiver.open(
    { ...large, size: RECEIVE_WINDOW },
    id,
  )
  const send = vi.fn()
  const write = async (size: number) => {
    await receiver.append(new ArrayBuffer(size))
    receiver.acknowledge(send)
  }
  await write(1)
  expect(send).toHaveBeenCalledExactlyOnceWith(1)
  await write(2)
  vi.advanceTimersByTime(149)
  expect(send).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenLastCalledWith(3)
  await write(1024 ** 2)
  expect(send).toHaveBeenLastCalledWith(1024 ** 2 + 3)
  vi.advanceTimersByTime(150)
  expect(send).toHaveBeenCalledTimes(3)
  await receiver.dispose()
})

it('取消发生在两次进度确认之间，先前排定的回报不能继续发送', async () => {
  vi.useFakeTimers()
  const life = new AbortController()
  const receiver = await FileReceiver.open(
    { ...large, size: 3 },
    id,
    undefined,
    life.signal,
  )
  const send = vi.fn()
  await receiver.append(new ArrayBuffer(1))
  receiver.acknowledge(send)
  await receiver.append(new ArrayBuffer(1))
  receiver.acknowledge(send)
  vi.advanceTimersByTime(149)
  life.abort()
  vi.advanceTimersByTime(1)
  expect(send).toHaveBeenCalledExactlyOnceWith(1)
  await receiver.dispose()
})

it('目标文件校验失败时撤销写入，不提交覆盖或回读原文件', async () => {
  const abort = vi.fn(async () => {})
  const close = vi.fn()
  const getFile = vi.fn()
  const handle = {
    createWritable: async () => ({
      write: vi.fn(),
      truncate: vi.fn(),
      abort,
      close,
    }),
    getFile,
  } as unknown as FileSystemFileHandle
  const receiver = await FileReceiver.open(
    { ...large, size: 2, sha256: await sha256('12') },
    id,
    handle,
  )
  await expect(
    receiver.append(Uint8Array.of(49, 51).buffer),
  ).rejects.toMatchObject({
    category: 'integrity',
  })
  await receiver.dispose()
  expect(abort).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  expect(getFile).not.toHaveBeenCalled()
  expect(receiver.deviceResult).toBeUndefined()
})

it('A4 非二进制、空片和超窗分片不进入写入队列', async () => {
  const receiver = await FileReceiver.open(
    { ...large, size: RECEIVE_WINDOW + 1 },
    id,
  )
  const fail = vi.fn()
  const done = vi.fn()
  for (const invalid of [
    'text',
    new ArrayBuffer(0),
    new ArrayBuffer(RECEIVE_WINDOW + 1),
  ])
    receiver.enqueue(invalid, vi.fn(), done, fail)
  await receiver.whenIdle
  expect(fail).toHaveBeenCalledTimes(3)
  expect(done).not.toHaveBeenCalled()
  expect(receiver.bytesReceived).toBe(0)
  await receiver.dispose()
})

it('Blob 与二进制分片按入队顺序校验，写入前就拒绝超过约定总量的分片', async () => {
  const receiver = await FileReceiver.open(
    { ...large, size: 3, sha256: await sha256('123') },
    id,
  )
  const written = vi.fn<(video?: ReceivedVideo) => void>()
  const verifying = vi.fn()
  const fail = vi.fn()
  receiver.enqueue(new Blob(['12']), verifying, written, fail)
  receiver.enqueue(Uint8Array.of(51).buffer, verifying, written, fail)
  receiver.enqueue(new ArrayBuffer(1), verifying, written, fail)
  expect(fail).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('超过声明的文件大小'),
  )
  expect(receiver.bytesReceived).toBe(0)
  await receiver.whenIdle
  expect(verifying).toHaveBeenCalledOnce()
  expect(written).toHaveBeenCalledTimes(2)
  expect(written).toHaveBeenNthCalledWith(1, undefined)
  const call = written.mock.calls[1]
  assert.isDefined(call)
  const video = call[0]
  expect(video?.file.size).toBe(3)
  await video?.release()
})

it('读取 Blob 期间取消，当前和后续分片都不写入、不回报进度或失败', async () => {
  const life = new AbortController()
  const receiver = await FileReceiver.open(
    { ...large, size: 3 },
    id,
    undefined,
    life.signal,
  )
  const chunk = new Blob(['12'])
  const read = vi
    .spyOn(chunk, 'arrayBuffer')
    .mockImplementationOnce(async () => {
      life.abort()
      return Uint8Array.of(49, 50).buffer
    })
  const callback = vi.fn()
  receiver.enqueue(chunk, callback, callback, callback)
  receiver.enqueue(Uint8Array.of(51).buffer, callback, callback, callback)
  await receiver.whenIdle
  expect(read).toHaveBeenCalledOnce()
  expect(receiver.bytesReceived).toBe(0)
  expect(callback).not.toHaveBeenCalled()
  await receiver.dispose()
})

it('跨周期慢写按实际等待拆分，已到达的积压不算写入速度，落盘后保留峰值', async () => {
  vi.useFakeTimers()
  const { write } = disk()
  const receiver = await FileReceiver.open(large, id)
  const samples = new TransferSamples(receiver)
  write.mockImplementationOnce(
    () => new Promise(resolve => setTimeout(resolve, 12_000)),
  )
  const written = vi.fn()
  receiver.enqueue(new ArrayBuffer(1024), vi.fn(), written, vi.fn())
  receiver.enqueue(new ArrayBuffer(1024), vi.fn(), written, vi.fn())
  await vi.advanceTimersByTimeAsync(10_000)
  samples.sample()
  expect(written).not.toHaveBeenCalled()
  expect(samples.details).toContain('到达 2 KB · 写入 0 B（0 B/s）')
  expect(samples.details).toContain(
    '写入耗时 10000 ms · 积压 0 B → 2 KB，峰值 2 KB',
  )
  await vi.advanceTimersByTimeAsync(2_000)
  await receiver.whenIdle
  samples.sample()
  expect(written).toHaveBeenCalledTimes(2)
  expect(samples.details).toContain('到达 0 B · 写入 2 KB（1 KB/s）')
  expect(samples.details).toContain(
    '写入耗时 2000 ms · 积压 2 KB → 0 B，峰值 2 KB',
  )
  await receiver.dispose()
})
