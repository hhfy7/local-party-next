import { resumeSink, ResumeUnavailable, type ResumeRequest } from './resumeSink'
import {
  canOpenResumeStore,
  diskDirectory,
  temporaryLockName,
  isTemporaryId,
} from './resumeStore'
import { TransferActivity } from './transferSamples'
import { cleanIndexedTransfers, indexedSink } from './indexedSink'
import { createSHA256, type IHasher } from 'hash-wasm'
import type { FileIdentity, TransferFileInfo } from '@local-party/shared'

export const MEMORY_TRANSFER_LIMIT = 128 * 1024 ** 2
export const RECEIVE_WINDOW = 4 * 1024 ** 2
const ACK_BYTES = 1 * 1024 ** 2
const ACK_INTERVAL = 150

export function canChooseDestination(size: number) {
  return size > MEMORY_TRANSFER_LIMIT && !!window.showSaveFilePicker
}

export interface ReceivedVideo {
  savedToDevice?: boolean
  file: File
  identity: FileIdentity
  release: () => Promise<void>
}

export interface Sink {
  // Resumable sinks feed the shared hasher at durable segment boundaries.
  // Other sinks leave hashing each incoming chunk to FileReceiver.
  offset?: number
  resumeExpiresAt?: number
  append: (bytes: ArrayBuffer) => Promise<number>
  finish: () => Promise<File>
  dispose: (keep?: boolean) => Promise<void>
}

function memorySink(info: TransferFileInfo): Sink {
  let chunks: ArrayBuffer[] = []
  return {
    async append(bytes) {
      chunks.push(bytes)
      return bytes.byteLength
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

async function holdEntry(id: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(temporaryLockName(id), async () => {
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

// Run on room entry, even if the next visit never receives another large file.
export async function cleanTemporaryTransfers() {
  await Promise.allSettled([cleanIndexedTransfers(), cleanDiskTransfers()])
}

async function cleanDiskTransfers() {
  if (!navigator.storage?.getDirectory || !navigator.locks) return
  const directory = await diskDirectory(false)
  // An exclusive Web Lock lives as long as the staged or playable file. A browser
  // crash drops its lock, so a later transfer can clean abandoned entries safely.
  for await (const entry of directory.values()) {
    if (entry.kind !== 'file' || !isTemporaryId(entry.name)) continue
    await navigator.locks.request(
      temporaryLockName(entry.name),
      { ifAvailable: true },
      async lock => {
        if (lock) await directory.removeEntry(entry.name).catch(() => {})
      },
    )
  }
}

async function diskSink(info: TransferFileInfo, id: string): Promise<Sink> {
  if (!navigator.storage?.getDirectory || !navigator.locks)
    throw new Error('此浏览器不支持大文件安全暂存，请在双方分别打开同一视频')
  const directory = await diskDirectory()
  const name = id
  const unlock = await holdEntry(name)
  const cleanup = async () => {
    try {
      await directory.removeEntry(name).catch(() => {})
    } finally {
      unlock()
    }
  }
  try {
    const handle = await directory.getFileHandle(name, { create: true })
    return await writableSink(info, handle, cleanup)
  } catch (error) {
    await cleanup()
    throw error
  }
}

async function writableSink(
  info: TransferFileInfo,
  handle: FileSystemFileHandle,
  cleanup?: () => Promise<void>,
): Promise<Sink> {
  const writer = await handle.createWritable()
  try {
    await writer.write(new Uint8Array(1))
    await writer.truncate(0)
  } catch (error) {
    await writer.abort().catch(() => {})
    throw error
  }
  let closed = false
  let disposed = false
  return {
    async append(bytes) {
      await writer.write(bytes)
      return bytes.byteLength
    },
    async finish() {
      // Native writable streams stage changes until close. The caller checks the digest first.
      await writer.close()
      closed = true
      try {
        return new File([await handle.getFile()], info.name, {
          type: info.type,
        })
      } catch (error) {
        if (cleanup) throw error
        throw new ReceiveError(
          '接收设备上的文件可能已保存，但无法确认是否完整。请先检查所选位置的文件。',
          'storage',
        )
      }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      if (!closed) await writer.abort().catch(() => {})
      await cleanup?.()
    },
  }
}

function storageErrorName(error: unknown) {
  return error instanceof DOMException || error instanceof Error
    ? error.name
    : 'UnknownError'
}

export class ReceiveError extends Error {
  constructor(
    message: string,
    readonly category: 'storage' | 'quota' | 'integrity',
  ) {
    super(message)
  }
}

function deviceError(error: unknown) {
  const name = storageErrorName(error)
  return new ReceiveError(
    `无法写入所选保存位置（${name}），请检查权限和可用空间，或更换保存位置。`,
    'storage',
  )
}

function storageError(error: unknown) {
  const name = storageErrorName(error)
  if (name === 'SecurityError' || name === 'NotSupportedError')
    return new ReceiveError(
      `此页面不支持大文件暂存（${name}），请在可信 HTTPS 中打开房间，或在本机选择同一影片`,
      'storage',
    )
  return new ReceiveError(
    name === 'QuotaExceededError'
      ? `接收设备的临时存储空间不足（QuotaExceededError），${window.showSaveFilePicker ? '请释放空间，或重新分享时选择保存位置' : '请释放空间后重试，或通过系统传送文件后在房间选片'}`
      : `无法写入浏览器临时存储（${name}），请检查可用空间或在本机打开同一影片`,
    name === 'QuotaExceededError' ? 'quota' : 'storage',
  )
}

async function temporarySink(info: TransferFileInfo, id: string) {
  try {
    return await diskSink(info, id)
  } catch (error) {
    if (storageErrorName(error) === 'QuotaExceededError')
      throw storageError(error)
    // Some browsers have IndexedDB but no OPFS writable streams or Web Locks.
    try {
      return await indexedSink(info, id)
    } catch (fallbackError) {
      throw storageError(fallbackError)
    }
  }
}

export class FileReceiver {
  readonly activity = new TransferActivity()
  private processed = 0
  private received = 0
  private handedOff = false
  private cleanup?: Promise<void>
  private queued = 0
  private peakBacklog = 0
  private writing = Promise.resolve()
  private progressTimer: ReturnType<typeof setTimeout> | undefined
  private lastAckAt = 0
  private acknowledged = 0
  firstChunk?: number
  committing = false
  deviceResult?: { status: 'saved' } | { status: 'failed'; reason: string }

  private constructor(
    private info: TransferFileInfo,
    private sink: Sink,
    private hash: IHasher,
    private toDevice: boolean,
    private signal?: AbortSignal,
  ) {}

  get initialOffset() {
    return this.sink.offset
  }

  get resumeExpired() {
    const deadline = this.sink.resumeExpiresAt
    return deadline !== undefined && Date.now() >= deadline
  }

  static async open(
    info: TransferFileInfo,
    id: string,
    destination?: FileSystemFileHandle,
    signal?: AbortSignal,
    resume?: ResumeRequest,
  ) {
    const hash = await createSHA256()
    // A cancelled continuation still has to revoke the selected checkpoint
    // under its lock, even if the hash or store had not opened yet.
    if (!resume?.decision || signal?.reason !== 'discard')
      signal?.throwIfAborted()
    let sink: Sink
    if (destination) {
      sink = await writableSink(info, destination).catch(error => {
        throw deviceError(error)
      })
    } else if (info.size <= MEMORY_TRANSFER_LIMIT) {
      sink = memorySink(info)
    } else if (resume && (await canOpenResumeStore())) {
      sink = await resumeSink(resume, info, id, hash, signal).catch(error => {
        if (error instanceof ResumeUnavailable) throw error
        throw storageError(error)
      })
    } else {
      if (resume?.decision)
        throw new ResumeUnavailable('无法读取本机暂存，请重新选择接收方式。')
      sink = await temporarySink(info, id)
    }
    const receiver = new FileReceiver(info, sink, hash, !!destination, signal)
    const offset = sink.offset ?? 0
    receiver.processed =
      receiver.queued =
      receiver.received =
      receiver.acknowledged =
        offset
    return receiver
  }

  get bytesReceived() {
    return this.received
  }

  get allQueued() {
    return this.queued === this.info.size
  }

  get bytesQueued() {
    return this.queued
  }

  takePeakBacklog() {
    const peak = this.peakBacklog
    this.peakBacklog = this.queued - this.received
    return peak
  }

  get whenIdle() {
    return this.writing
  }

  // Queue and window apply to the bytes accepted from the ordered channel.
  // Acknowledgements only cover bytes the storage backend has actually written.
  enqueue(
    chunk: unknown,
    onVerifying: () => void,
    onWritten: (video?: ReceivedVideo) => void,
    onFailure: (reason: string, category?: ReceiveError['category']) => void,
    canProgress?: () => boolean,
  ) {
    if (!(chunk instanceof ArrayBuffer || chunk instanceof Blob))
      return onFailure('收到非二进制分片，请重新分享')
    const length = chunk instanceof Blob ? chunk.size : chunk.byteLength
    this.firstChunk ??= length
    if (!length) return onFailure('收到空分片，请重新分享')
    if (this.queued - this.received + length > RECEIVE_WINDOW)
      return onFailure('未写入的分片超过接收窗口，请重新分享')
    if (this.queued + length > this.info.size)
      return onFailure('收到的字节超过声明的文件大小，请重新分享')
    this.queued += length
    this.peakBacklog = Math.max(this.peakBacklog, this.queued - this.received)
    this.writing = this.writing.then(async () => {
      try {
        if (this.signal?.aborted) return
        const data = chunk instanceof Blob ? await chunk.arrayBuffer() : chunk
        if (this.signal?.aborted || canProgress?.() === false) return
        const video = await this.append(data, onVerifying)
        if (!this.signal?.aborted && canProgress?.() !== false) onWritten(video)
        else if (video) await video.release()
      } catch (error) {
        if (!this.signal?.aborted)
          onFailure(
            error instanceof Error ? error.message : '接收文件失败',
            error instanceof ReceiveError ? error.category : undefined,
          )
      }
    })
  }

  acknowledge(send: (bytes: number) => void) {
    if (this.received <= this.acknowledged) return
    const flush = () => {
      this.progressTimer = undefined
      if (this.signal?.aborted || this.received <= this.acknowledged) return
      this.acknowledged = this.received
      this.lastAckAt = performance.now()
      send(this.acknowledged)
    }
    const elapsed = performance.now() - this.lastAckAt
    if (
      !this.acknowledged ||
      this.received - this.acknowledged >= ACK_BYTES ||
      elapsed >= ACK_INTERVAL
    ) {
      clearTimeout(this.progressTimer)
      flush()
    } else if (!this.progressTimer) {
      this.progressTimer = setTimeout(flush, ACK_INTERVAL - elapsed)
    }
  }

  private writeError(error: unknown) {
    const failure =
      error instanceof ReceiveError
        ? error
        : this.toDevice
          ? deviceError(error)
          : storageError(error)
    // An in-flight close can settle after the room has already disconnected.
    if (this.toDevice)
      this.deviceResult = { status: 'failed', reason: failure.message }
    return failure
  }

  async append(
    chunk: ArrayBuffer,
    onVerifying?: () => void,
  ): Promise<ReceivedVideo | undefined> {
    if (!(chunk instanceof ArrayBuffer))
      throw new Error('收到非二进制分片，请重新分享')
    if (!chunk.byteLength) throw new Error('收到空分片，请重新分享')
    if (this.processed + chunk.byteLength > this.info.size)
      throw new Error(
        `收到的字节超过声明的文件大小（${this.info.size} B），请重新分享`,
      )
    this.activity.set('write')
    try {
      this.received += await this.sink.append(chunk)
    } catch (error) {
      throw this.writeError(error)
    } finally {
      this.activity.set()
    }
    this.signal?.throwIfAborted()
    if (this.initialOffset === undefined)
      this.hash.update(new Uint8Array(chunk))
    this.processed += chunk.byteLength
    if (this.processed !== this.info.size) return
    clearTimeout(this.progressTimer)
    onVerifying?.()
    // The verification callback can expire the session. Do not start an
    // irreversible device close after the final write ran out of time.
    this.signal?.throwIfAborted()
    const sha256 = this.hash.digest()
    if (sha256 !== this.info.sha256)
      throw new ReceiveError('视频校验失败，请重新分享', 'integrity')
    this.committing = true
    let file: File
    try {
      file = await this.sink.finish()
      if (file.size !== this.info.size)
        throw new ReceiveError(
          '文件写入不完整，请检查接收设备空间后重新分享',
          'storage',
        )
      if (this.toDevice) this.deviceResult = { status: 'saved' }
    } catch (error) {
      throw this.writeError(error)
    } finally {
      this.committing = false
    }
    this.handedOff = true
    return {
      file,
      savedToDevice: this.toDevice,
      identity: { fileName: file.name, fileSize: file.size, fileHash: sha256 },
      release: this.release,
    }
  }

  private release = (keep = false) => (this.cleanup ??= this.sink.dispose(keep))

  async dispose(keep = false) {
    clearTimeout(this.progressTimer)
    await this.writing
    if (!this.handedOff) await this.release(keep)
  }
}
