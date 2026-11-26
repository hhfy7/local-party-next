// Keep at most 512 KiB queued. Resume when the browser drains half of it.
const HIGH_WATER_MARK = 512 * 1024
const DEFAULT_CHUNK_SIZE = 64 * 1024

export class FileSender {
  private offset = 0
  private stopped = false
  private reader = new FileReader()
  private readonly chunkSize: number

  constructor(
    private file: File,
    private channel: RTCDataChannel,
    maxMessageSize: number | undefined,
    private onProgress: (bytes: number) => void,
    private onError: (message: string) => void,
  ) {
    this.chunkSize = Math.min(
      DEFAULT_CHUNK_SIZE,
      maxMessageSize || DEFAULT_CHUNK_SIZE,
    )
  }

  start() {
    this.reader.onerror = () => this.onError('无法读取视频文件')
    this.reader.onload = () => {
      if (this.stopped) return
      const chunk = this.reader.result
      if (!(chunk instanceof ArrayBuffer)) {
        this.onError('无法读取视频分片')
        return
      }
      try {
        this.channel.send(chunk)
      } catch {
        this.onError('发送失败，请重新分享')
        return
      }
      this.offset += chunk.byteLength
      this.onProgress(this.offset)
      this.readNext()
    }
    this.channel.bufferedAmountLowThreshold = HIGH_WATER_MARK / 2
    this.channel.onbufferedamountlow = () => this.readNext()
    this.readNext()
  }

  private readNext() {
    if (
      this.stopped ||
      this.offset >= this.file.size ||
      this.reader.readyState === FileReader.LOADING
    )
      return
    if (this.channel.bufferedAmount >= HIGH_WATER_MARK) return
    this.reader.readAsArrayBuffer(
      this.file.slice(this.offset, this.offset + this.chunkSize),
    )
  }

  stop() {
    this.stopped = true
    this.channel.onbufferedamountlow = null
    this.reader.abort()
  }
}
