import type { TransferFileInfo } from '@local-party/shared/src/types'

export class FileReceiver {
  private chunks: ArrayBuffer[] = []
  private received = 0
  constructor(private file: TransferFileInfo) {}

  get bytesReceived() {
    return this.received
  }

  append(chunk: ArrayBuffer): File | undefined {
    if (
      !(chunk instanceof ArrayBuffer) ||
      !chunk.byteLength ||
      this.received + chunk.byteLength > this.file.size
    ) {
      throw new Error('收到的分片与文件大小不符，请重新分享')
    }
    this.chunks.push(chunk)
    this.received += chunk.byteLength
    if (this.received === this.file.size) {
      const file = new File(this.chunks, this.file.name, {
        type: this.file.type,
      })
      this.chunks = []
      return file
    }
  }
}
