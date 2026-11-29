import { describe, expect, it, vi } from 'vitest'
import { FileSender } from '../FileSender'

function makeSender(size: number, maxMessageSize: number) {
  const channel = {
    send: vi.fn(),
    bufferedAmount: 0,
    onbufferedamountlow: null as (() => void) | null,
  }
  const onError = vi.fn()
  const sender = new FileSender(
    new File([new Uint8Array(size)], 'movie.mp4'),
    channel as unknown as RTCDataChannel,
    maxMessageSize,
    onError,
  )
  return { sender, channel, onError }
}

describe('FileSender', () => {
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
    expect(cancelled.channel.send).not.toHaveBeenCalled()
  })
})
