import { frame, HEADER_BYTES } from './resumeProtocol'
import { TransferActivity } from './transferSamples'
import { RECEIVE_WINDOW } from './FileReceiver'

// Bound both the browser queue and bytes not yet written by the receiver.
const HIGH_WATER_MARK = 512 * 1024
const DEFAULT_CHUNK_SIZE = 16 * 1024
const MAX_NEGOTIATED_CHUNK_SIZE = 256 * 1024

export class FileSender {
  readonly activity = new TransferActivity()
  firstChunk?: number
  private offset = 0
  private stopped = false
  private paused = false
  private acknowledged = 0
  private reader = new FileReader()
  private chunkSize: number

  constructor(
    private file: File,
    private channel: RTCDataChannel,
    maxMessageSize: number | undefined,
    private onError: (message: string, kind: 'send' | 'read') => void,
    private onFirstSend?: () => void,
    private initialOffset?: number,
  ) {
    this.offset = this.acknowledged = initialOffset ?? 0
    this.chunkSize =
      maxMessageSize && maxMessageSize >= 1
        ? Math.min(MAX_NEGOTIATED_CHUNK_SIZE, Math.floor(maxMessageSize))
        : DEFAULT_CHUNK_SIZE
  }

  private get header() {
    return this.initialOffset === undefined ? 0 : HEADER_BYTES
  }

  acknowledge(bytes: number) {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes <= this.acknowledged ||
      bytes > this.offset
    )
      return false
    this.acknowledged = bytes
    this.readNext()
    return true
  }

  get bytesAcknowledged() {
    return this.acknowledged
  }

  get allQueued() {
    return this.offset === this.file.size
  }

  get bytesQueued() {
    return this.offset
  }

  start(canSend?: () => boolean) {
    if (this.chunkSize <= this.header) {
      this.onError('文件通道可用分片过小，请重新分享', 'send')
      return
    }
    this.reader.onerror = () => this.onError('无法读取视频文件', 'read')
    this.reader.onload = () => {
      if (this.stopped || this.paused || canSend?.() === false) return
      const chunk = this.reader.result
      if (!(chunk instanceof ArrayBuffer)) {
        this.onError('无法读取视频分片', 'read')
        return
      }
      try {
        this.channel.send(this.header ? frame(this.offset, chunk) : chunk)
      } catch (error) {
        // A synchronous size rejection did not enqueue any bytes. Retry this offset.
        if (error instanceof TypeError && chunk.byteLength > 1024) {
          this.chunkSize = Math.max(1024, Math.floor(chunk.byteLength / 2))
          this.readNext()
          return
        }
        const name = error instanceof Error ? error.name : 'UnknownError'
        this.onError(
          `通道拒绝发送 ${chunk.byteLength} B 分片（${name}），请重新分享`,
          'send',
        )
        return
      }
      if (this.firstChunk === undefined) {
        this.firstChunk = chunk.byteLength
        this.onFirstSend?.()
      }
      this.offset += chunk.byteLength
      this.readNext()
    }
    this.channel.bufferedAmountLowThreshold = HIGH_WATER_MARK / 2
    this.channel.onbufferedamountlow = () => this.readNext()
    this.readNext()
  }

  private readNext() {
    if (this.stopped || this.paused || this.allQueued) {
      this.activity.set()
      return
    }
    if (this.reader.readyState === FileReader.LOADING) {
      this.activity.set('read')
      return
    }
    const queue = this.channel.bufferedAmount + this.header >= HIGH_WATER_MARK
    const ack = this.offset - this.acknowledged >= RECEIVE_WINDOW
    if (queue || ack) {
      this.activity.set(queue && ack ? 'both' : queue ? 'queue' : 'ack')
      return
    }
    this.activity.set('read')
    this.reader.readAsArrayBuffer(
      this.file.slice(
        this.offset,
        this.offset +
          Math.min(
            this.chunkSize - this.header,
            RECEIVE_WINDOW - (this.offset - this.acknowledged),
            HIGH_WATER_MARK - this.channel.bufferedAmount - this.header,
          ),
      ),
    )
  }

  setPaused(paused: boolean) {
    if (this.stopped || this.paused === paused) return
    this.paused = paused
    // A read finishing during a pause never advanced the queue offset.
    this.readNext()
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.activity.set()
    this.channel.onbufferedamountlow = null
    this.reader.onload = null
    this.reader.onerror = null
    this.reader.abort()
  }
}
