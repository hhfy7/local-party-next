import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanTemporaryTransfers,
  FileReceiver,
  MEMORY_TRANSFER_LIMIT,
  RECEIVE_WINDOW,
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
