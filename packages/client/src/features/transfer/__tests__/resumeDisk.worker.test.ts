// @vitest-environment node
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { DiskCommand } from '../resumeDisk.worker'

// Run the worker's message handler with a controlled OPFS handle. The caller
// treats a null reply as permission to record a new checkpoint.
const port = {
  postMessage: vi.fn(),
  onmessage: undefined as
    ((event: MessageEvent<DiskCommand>) => Promise<void>) | undefined,
}

beforeAll(async () => {
  vi.stubGlobal('self', port)
  await import('../resumeDisk.worker')
})
afterEach(async () => {
  await send({ close: true })
  vi.useRealTimers()
})
afterAll(() => vi.unstubAllGlobals())

async function send(data: DiskCommand) {
  port.postMessage.mockClear()
  await port.onmessage!(new MessageEvent('message', { data }))
  expect(port.postMessage).toHaveBeenCalledOnce()
  return port.postMessage.mock.calls[0]![0]
}

function file() {
  const access = {
    write: vi.fn((data: Uint8Array) => data.byteLength),
    truncate: vi.fn(),
    flush: vi.fn(),
    close: vi.fn(),
  }
  const handle = {
    createSyncAccessHandle: vi.fn(async () => access),
  }
  return { access, open: handle as unknown as FileSystemFileHandle }
}

it('获取文件锁时刚好到期，必须先关闭，不能截断原断点', async () => {
  vi.useFakeTimers()
  const { access, open } = file()
  const pending = send({ open, offset: 1024, expiresAt: Date.now() + 1 })
  vi.advanceTimersByTime(1)
  expect(await pending).toBe('TimeoutError')
  expect(access.close).toHaveBeenCalledOnce()
  expect(access.truncate).not.toHaveBeenCalled()
  expect(access.write).not.toHaveBeenCalled()
})

it('重开只截断未确认尾段，超过 4 GiB 的绝对偏移不被截短，刷盘成功后才回执', async () => {
  const { access, open } = file()
  const offset = 2 ** 32 + 1024
  expect(await send({ open, offset, expiresAt: undefined })).toBeNull()
  expect(access.write).not.toHaveBeenCalled()
  expect(access.truncate).toHaveBeenCalledExactlyOnceWith(offset)
  expect(access.truncate).toHaveBeenCalledBefore(access.flush)
  access.flush.mockClear()
  const write = Uint8Array.of(11, 12, 13)
  expect(await send({ write, offset })).toBeNull()
  expect(access.write).toHaveBeenCalledExactlyOnceWith(write, { at: offset })
  expect(access.write).toHaveBeenCalledBefore(access.flush)
  expect(access.flush).toHaveBeenCalledBefore(port.postMessage)
  expect(await send({ close: true })).toBeNull()
  expect(access.close).toHaveBeenCalledOnce()
})

it.each(['短写', '刷盘失败'])(
  '%s不能确认分片，清理时不重复关闭',
  async failure => {
    const { access, open } = file()
    expect(await send({ open, offset: 1024, expiresAt: undefined })).toBeNull()
    access.flush.mockClear()
    if (failure === '短写') access.write.mockReturnValueOnce(1)
    else
      access.flush.mockImplementationOnce(() => {
        throw new DOMException('写入失败', 'NotReadableError')
      })
    expect(await send({ write: Uint8Array.of(1, 2), offset: 1024 })).toBe(
      failure === '短写' ? 'QuotaExceededError' : 'NotReadableError',
    )
    expect(access.close).toHaveBeenCalledOnce()
    expect(access.close).toHaveBeenCalledBefore(port.postMessage)
    expect(await send({ close: true })).toBeNull()
    expect(access.close).toHaveBeenCalledOnce()
  },
)
