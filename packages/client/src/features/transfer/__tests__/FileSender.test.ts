import { describe, expect, it, vi } from 'vitest'
import { FileSender } from '../FileSender'
import { RECEIVE_WINDOW } from '../FileReceiver'
import { HEADER_BYTES, payload } from '../resumeProtocol'

function makeSender(
  size: number | Uint8Array<ArrayBuffer>,
  maxMessageSize: number | undefined,
  offset?: number,
) {
  const channel = {
    send: vi.fn(),
    bufferedAmount: 0,
    onbufferedamountlow: null as (() => void) | null,
  }
  const onError = vi.fn()
  const submitted = vi.fn()
  const sender = new FileSender(
    new File(
      [typeof size === 'number' ? new Uint8Array(size) : size],
      'movie.mp4',
    ),
    channel as unknown as RTCDataChannel,
    maxMessageSize,
    onError,
    submitted,
    offset,
  )
  return { sender, channel, onError, submitted }
}

describe('FileSender', () => {
  it('暂停后不受缓冲区或确认唤醒，恢复后从未发送的偏移继续', async () => {
    const { sender, channel } = makeSender(10, 4)
    channel.send.mockImplementationOnce(() => sender.setPaused(true))
    sender.start()
    await vi.waitFor(() => expect(sender.bytesQueued).toBe(4))
    sender.acknowledge(4)
    channel.onbufferedamountlow?.()
    expect(sender.bytesQueued).toBe(4)
    sender.setPaused(false)
    sender.setPaused(false)
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    expect(channel.send.mock.calls.map(([chunk]) => chunk.byteLength)).toEqual([
      4, 4, 2,
    ])
    sender.stop()
  })
  it('按协商上限分片，最后一片发送后才全部入队', async () => {
    const { sender, channel } = makeSender(10, 4)
    expect(sender.allQueued).toBe(false)
    sender.start()
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    expect(channel.send.mock.calls.map(([chunk]) => chunk.byteLength)).toEqual([
      4, 4, 2,
    ])
  })
  it('积压时停读，浏览器通知后继续', async () => {
    const { sender, channel } = makeSender(3, 2)
    channel.bufferedAmount = 512 * 1024
    sender.start()
    expect(channel.send).not.toHaveBeenCalled()
    channel.bufferedAmount = 0
    channel.onbufferedamountlow?.()
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2))
  })
  it('只接受已入队字节的递增整数确认，过早的整片确认不影响后续发送', async () => {
    const { sender, channel } = makeSender(4, 2)
    channel.send.mockImplementationOnce(() => {
      channel.bufferedAmount = 512 * 1024
    })
    sender.start()
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledOnce())
    for (const bytes of [-1, 0, NaN, 1.5, 3, 4])
      expect(sender.acknowledge(bytes)).toBe(false)
    expect(sender.acknowledge(2)).toBe(true)
    expect(sender.acknowledge(2)).toBe(false)
    expect(sender.acknowledge(1)).toBe(false)
    expect(sender.allQueued).toBe(false)

    channel.bufferedAmount = 0
    channel.onbufferedamountlow?.()
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    expect(channel.send).toHaveBeenCalledTimes(2)
    expect(sender.acknowledge(4)).toBe(true)
    sender.stop()
  })
  it('取消后不再继续，发送异常也不会报告进度', async () => {
    const cancelled = makeSender(3, 2)
    cancelled.sender.start()
    cancelled.sender.stop()
    const { sender, channel, onError } = makeSender(3, 2)
    channel.send.mockImplementation(() => {
      throw new Error('closed')
    })
    sender.start()
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce())
    expect(sender.allQueued).toBe(false)
    expect(sender.firstChunk).toBeUndefined()
    expect(cancelled.channel.send).not.toHaveBeenCalled()
  })
  it('发送量受接收确认窗口限制，收到写入确认后才继续', async () => {
    const { sender, channel } = makeSender(RECEIVE_WINDOW + 1, 64 * 1024)
    sender.start()
    const queued = () =>
      channel.send.mock.calls.reduce(
        (sum, [chunk]) => sum + chunk.byteLength,
        0,
      )
    await vi.waitFor(() => expect(queued()).toBe(RECEIVE_WINDOW), {
      timeout: 5000,
    })
    expect(sender.allQueued).toBe(false)
    expect(sender.acknowledge(RECEIVE_WINDOW)).toBe(true)
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    expect(queued()).toBe(RECEIVE_WINDOW + 1)
    sender.stop()
  })
})

it('在协商支持时用 256 KiB 减少读取和写入任务，同时保持接收窗口', async () => {
  const { sender, channel } = makeSender(RECEIVE_WINDOW + 3, 1024 * 1024)
  sender.start()
  await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(16))
  expect(
    channel.send.mock.calls.every(([chunk]) => chunk.byteLength === 256 * 1024),
  ).toBe(true)
  expect(sender.allQueued).toBe(false)
  expect(sender.acknowledge(RECEIVE_WINDOW)).toBe(true)
  await vi.waitFor(() => expect(sender.allQueued).toBe(true))
  expect(channel.send.mock.calls[16]?.[0].byteLength).toBe(3)
  sender.stop()
})

it('协商值缺失时从 16 KiB 开始', async () => {
  const { sender, channel } = makeSender(16385, undefined)
  sender.start()
  await vi.waitFor(() => expect(sender.allQueued).toBe(true))
  expect(channel.send.mock.calls.map(([chunk]) => chunk.byteLength)).toEqual([
    16384, 1,
  ])
})

it('通道拒绝长度时从相同偏移缩小重读，最后一字节只发一次', async () => {
  const source = Uint8Array.from({ length: 32769 }, (_, i) => i % 251)
  const accepted: number[] = []
  const channel = {
    bufferedAmount: 0,
    send(chunk: ArrayBuffer) {
      if (chunk.byteLength > 8192) throw new TypeError('Message too large')
      accepted.push(...new Uint8Array(chunk))
    },
  }
  const failed = vi.fn()
  const sender = new FileSender(
    new File([source], 'video'),
    channel as unknown as RTCDataChannel,
    65536,
    failed,
  )
  sender.start()
  await vi.waitFor(() => expect(sender.allQueued).toBe(true))
  expect(failed).not.toHaveBeenCalled()
  expect(sender.firstChunk).toBe(8192)
  expect(Uint8Array.from(accepted)).toEqual(source)
})

it.each([0, 3])(
  '续传从 %i 开始时把偏移头计入协商上限，读取中重复唤醒不会重复投递',
  async offset => {
    const original = Uint8Array.from([1, 2, 3, 4, 5, 6, 7])
    const { channel, onError, submitted, sender } = makeSender(
      original,
      HEADER_BYTES + 2,
      offset,
    )
    sender.start()
    channel.onbufferedamountlow?.()
    channel.onbufferedamountlow?.()
    await vi.waitFor(() => expect(sender.allQueued).toBe(true))
    let cursor = offset
    for (const [packet] of channel.send.mock.calls) {
      expect(packet.byteLength).toBeLessThanOrEqual(HEADER_BYTES + 2)
      const bytes = new Uint8Array(payload(packet, cursor)!)
      expect(bytes).toEqual(original.slice(cursor, cursor + 2))
      cursor += bytes.length
    }
    expect(cursor).toBe(original.length)
    expect(submitted).toHaveBeenCalledOnce()
    expect(sender.bytesAcknowledged).toBe(offset)
    expect(onError).not.toHaveBeenCalled()
    sender.stop()
  },
)

it('通道刚好只能容纳偏移头时立即报错，不能发送空帧', () => {
  const { channel, onError, sender } = makeSender(3, HEADER_BYTES, 0)
  sender.start()
  expect(onError).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('分片过小'),
    'send',
  )
  expect(channel.send).not.toHaveBeenCalled()
  expect(sender.bytesQueued).toBe(0)
  sender.stop()
})

it('原文件读取途中失效，按读取失败终止，不能发数据或上报进度', () => {
  const { sender, channel, onError } = makeSender(20, 10)
  const read = vi
    .spyOn(FileReader.prototype, 'readAsArrayBuffer')
    .mockImplementationOnce(function (this: FileReader) {
      this.dispatchEvent(new ProgressEvent('error'))
    })
  try {
    sender.start()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('读取'),
      'read',
    )
    expect(sender.bytesQueued).toBe(0)
    expect(channel.send).not.toHaveBeenCalled()
  } finally {
    read.mockRestore()
    sender.stop()
  }
})

it('窗口满且队列积压时只记双满，队列排空后只记等确认，暂停时停止计时', async () => {
  const { sender, channel } = makeSender(RECEIVE_WINDOW + 1, 256 * 1024)
  let queued = 0
  channel.send.mockImplementation((chunk: ArrayBuffer) => {
    queued += chunk.byteLength
    if (queued === RECEIVE_WINDOW) channel.bufferedAmount = 512 * 1024
  })
  sender.start()
  await vi.waitFor(() => expect(queued).toBe(RECEIVE_WINDOW), { timeout: 5000 })
  const clock = vi.spyOn(performance, 'now')
  try {
    const at = Math.ceil(performance.now())
    sender.activity.take(at)
    clock.mockReturnValue(at + 1000)
    channel.bufferedAmount = 0
    channel.onbufferedamountlow?.()
    clock.mockReturnValue(at + 4000)
    sender.setPaused(true)
    expect(sender.activity.take(at + 5000)).toEqual({
      read: 0,
      queue: 0,
      both: 1000,
      ack: 3000,
      write: 0,
    })
  } finally {
    clock.mockRestore()
    sender.stop()
  }
})
