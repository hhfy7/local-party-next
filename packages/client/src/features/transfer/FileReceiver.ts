import { createSHA256, type IHasher } from 'hash-wasm'
import type { FileIdentity, TransferFileInfo } from '@local-party/shared'

export const MEMORY_TRANSFER_LIMIT = 128 * 1024 ** 2
export const RECEIVE_WINDOW = 4 * 1024 ** 2

export interface ReceivedVideo {
  file: File
  identity: FileIdentity
  release: () => Promise<void>
}

interface Sink {
  append: (bytes: ArrayBuffer) => Promise<void>
  finish: () => Promise<File>
  dispose: () => Promise<void>
}

function memorySink(info: TransferFileInfo): Sink {
  let chunks: ArrayBuffer[] = []
  return {
    async append(bytes) {
      chunks.push(bytes)
    },
    async finish() {
      const file = new File(chunks, info.name, { type: info.type })
      chunks = []
      return file
    },
    async dispose() {
      chunks = []
    },
  }
}

const lockName = (id: string) => `local-party-transfer:${id}`

async function holdEntry(id: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(lockName(id), async () => {
        let release!: () => void
        const lifetime = new Promise<void>(done => {
          release = done
        })
        resolve(release)
        await lifetime
      })
      .catch(reject)
  })
}

async function diskSink(info: TransferFileInfo, id: string): Promise<Sink> {
  if (!navigator.storage?.getDirectory || !navigator.locks)
    throw new Error('此浏览器不支持大文件安全暂存，请在双方分别打开同一视频')
  const root = await navigator.storage.getDirectory()
  const directory = await root.getDirectoryHandle('local-party-transfers', {
    create: true,
  })
  // An exclusive Web Lock lives as long as the staged or playable file. A browser
  // crash drops its lock, so a later transfer can clean abandoned entries safely.
  for await (const entry of directory.values()) {
    if (entry.kind !== 'file' || !/^[a-f0-9]{32}$/.test(entry.name)) continue
    await navigator.locks.request(
      lockName(entry.name),
      { ifAvailable: true },
      async lock => {
        if (lock) await directory.removeEntry(entry.name).catch(() => {})
      },
    )
  }
  const estimate = await navigator.storage.estimate()
  if (
    estimate.quota !== undefined &&
    estimate.usage !== undefined &&
    estimate.quota - estimate.usage < info.size
  )
    throw new Error('浏览器可用存储空间不足')
  const name = id
  const unlock = await holdEntry(name)
  let handle: FileSystemFileHandle
  let writer: FileSystemWritableFileStream
  try {
    handle = await directory.getFileHandle(name, { create: true })
    writer = await handle.createWritable()
  } catch (error) {
    await directory.removeEntry(name).catch(() => {})
    unlock()
    throw error
  }
  let closed = false
  let disposed = false
  return {
    async append(bytes) {
      await writer.write(bytes)
    },
    async finish() {
      await writer.close()
      closed = true
      return new File([await handle.getFile()], info.name, { type: info.type })
    },
    async dispose() {
      if (disposed) return
      disposed = true
      if (!closed) await writer.abort().catch(() => {})
      try {
        await directory.removeEntry(name).catch(() => {})
      } finally {
        unlock()
      }
    },
  }
}

export class FileReceiver {
  private received = 0
  private handedOff = false

  private constructor(
    private info: TransferFileInfo,
    private sink: Sink,
    private hash: IHasher,
  ) {}

  static async open(info: TransferFileInfo, id: string) {
    const hash = await createSHA256()
    const sink =
      info.size <= MEMORY_TRANSFER_LIMIT
        ? memorySink(info)
        : await diskSink(info, id)
    return new FileReceiver(info, sink, hash)
  }

  get bytesReceived() {
    return this.received
  }

  async append(chunk: ArrayBuffer): Promise<ReceivedVideo | undefined> {
    if (
      !(chunk instanceof ArrayBuffer) ||
      !chunk.byteLength ||
      this.received + chunk.byteLength > this.info.size
    )
      throw new Error('收到的分片与文件大小不符，请重新分享')
    await this.sink.append(chunk)
    this.hash.update(new Uint8Array(chunk))
    this.received += chunk.byteLength
    if (this.received !== this.info.size) return
    const sha256 = this.hash.digest()
    if (sha256 !== this.info.sha256) throw new Error('视频校验失败，请重新分享')
    const file = await this.sink.finish()
    this.handedOff = true
    return {
      file,
      identity: { fileName: file.name, fileSize: file.size, fileHash: sha256 },
      release: () => this.sink.dispose(),
    }
  }

  async dispose() {
    if (!this.handedOff) await this.sink.dispose()
  }
}
