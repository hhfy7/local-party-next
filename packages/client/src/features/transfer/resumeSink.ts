import type { TransferFileInfo } from '@local-party/shared'
import type { IHasher } from 'hash-wasm'
import type { Sink } from './FileReceiver'
import { openDisk } from './resumeDisk'
import {
  ALIGNMENT,
  RESUME_TTL,
  block,
  blocks,
  canResume,
  diskFile,
  eraseResume,
  findResume,
  hasResumeData,
  lockResume,
  matchesResume,
  notifyResume,
  probeBlocks,
  revokeResume,
  rewind,
  sameVersion,
  saveResume,
  segments,
  type ResumeRecord,
  type ResumeScope,
  type ResumeVersion,
} from './resumeStore'

export interface ResumeRequest {
  scope: ResumeScope
  transferId: string
  onVerified?: (percent: number) => void
  decision?: ResumeVersion & { action: 'continue' | 'restart' }
}

export class ResumeUnavailable extends Error {}

const batchSize = 1024 ** 2

// Each checkpoint covers the whole prefix. Take a digest without hashing
// each byte twice. Only this in-memory hasher's own snapshots are restored.
function prefixDigest(hash: IHasher, data: Uint8Array) {
  hash.update(data)
  const state = hash.save()
  const digest = hash.digest()
  hash.load(state)
  return digest
}

// The invitation only authorizes a prefix verified before the original deadline.
// An async read, OPFS open or index transaction can span that deadline.
function checkDeadline(record: ResumeRecord, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (Date.now() >= record.expiresAt)
    throw new ResumeUnavailable('本机暂存已到期，请从头接收。')
}

// Rebuild the running hash in bounded reads. Only a contiguous, verified
// prefix is eligible, even when a crash left extra bytes in the OPFS file.
async function verifyPrefix(
  record: ResumeRecord,
  hash: IHasher,
  file?: File,
  signal?: AbortSignal,
  onVerified?: (percent: number) => void,
) {
  let offset = 0
  let reported = 0
  for (const part of await segments(record.id)) {
    checkDeadline(record, signal)
    if (
      offset >= record.bytes ||
      part.offset !== offset ||
      !Number.isSafeInteger(part.size) ||
      part.size <= 0 ||
      part.size % ALIGNMENT ||
      offset + part.size > record.bytes
    )
      break
    const blob = file
      ? file.slice(offset, offset + part.size)
      : await block(record.id, offset)
    if (!file) checkDeadline(record, signal)
    if (!blob || blob.size !== part.size) break
    const data = new Uint8Array(await blob.arrayBuffer())
    checkDeadline(record, signal)
    const before = hash.save()
    if (prefixDigest(hash, data) !== part.digest) {
      hash.load(before)
      break
    }
    offset += part.size
    const percent = Math.floor((100 * offset) / record.bytes)
    if (percent > reported) {
      checkDeadline(record, signal)
      reported = percent
      onVerified?.(percent)
    }
  }
  return offset
}

async function prepareResume(
  request: ResumeRequest,
  info: TransferFileInfo,
  id: string,
  hash: IHasher,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const { scope, transferId, decision } = request
  const previous = await findResume(scope)
  const valid =
    previous && matchesResume(previous, scope, info) && canResume(previous)
  if (decision && (!valid || !sameVersion(previous, decision)))
    throw new ResumeUnavailable('暂存已失效，请重新选择接收方式。')
  if (valid && !decision && (await hasResumeData(previous)))
    throw new ResumeUnavailable('发现已接收的部分，请确认是否继续。')
  if (valid && decision?.action === 'continue') {
    let handle: FileSystemFileHandle | undefined
    let offset = 0
    try {
      if (previous.disk) handle = await diskFile(previous, false)
      offset = await verifyPrefix(
        previous,
        hash,
        await handle?.getFile(),
        signal,
        request.onVerified,
      )
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError'))
        throw error
    }
    checkDeadline(previous, signal)
    if (!offset) {
      await eraseResume(previous)
      throw new ResumeUnavailable('没有可复用的暂存，请从头接收。')
    }
    const record = { ...previous, bytes: offset, transferId }
    // A failed reopen leaves the invitation pending. Keep the old card's
    // ownership until the writer is available and the index can commit.
    let writer: Awaited<ReturnType<typeof openDisk>> | undefined
    try {
      if (handle) writer = await openDisk(handle, offset, record.expiresAt)
      checkDeadline(record, signal)
      await rewind(record)
      checkDeadline(record, signal)
    } catch (error) {
      await writer?.close()
      checkDeadline(record, signal)
      throw error
    }
    return { record, handle, writer }
  }
  signal?.throwIfAborted()
  if (previous) await revokeResume(previous)
  const record: ResumeRecord = {
    ...scope,
    transferId,
    id,
    bytes: 0,
    size: info.size,
    sha256: info.sha256,
    disk: !!navigator.storage?.getDirectory,
    expiresAt: 0,
  }
  if (record.disk) {
    // Register before creating the file so a crash cannot orphan its bytes.
    await saveResume(record)
    let handle: FileSystemFileHandle | undefined
    try {
      handle = await diskFile(record, true)
      return { record, handle, writer: await openDisk(handle, 0) }
    } catch (error) {
      // If getting the directory itself was blocked, no file was created.
      await eraseResume({ ...record, disk: !!handle })
      if (error instanceof DOMException && error.name === 'QuotaExceededError')
        throw error
      record.disk = false
    }
  }
  await probeBlocks(id)
  await saveResume(record)
  return { record, handle: undefined, writer: undefined }
}

export async function resumeSink(
  request: ResumeRequest,
  info: TransferFileInfo,
  id: string,
  hash: IHasher,
  signal?: AbortSignal,
): Promise<Sink> {
  const unlock = await lockResume(request.scope)
  if (!unlock)
    throw new ResumeUnavailable('另一页面正在使用这份暂存，请稍后再试。')
  const prepared = await prepareResume(request, info, id, hash, signal).catch(
    async error => {
      try {
        // A cancel while the prefix is being read arrives before FileReceiver
        // owns the sink. Handle it under the same lease as the read.
        if (signal?.reason === 'discard' && request.decision) {
          const record = await findResume(request.scope)
          if (
            record &&
            (sameVersion(record, request.decision) ||
              (record.id === request.decision.id &&
                record.transferId === request.transferId))
          )
            await revokeResume(record)
        }
        throw error
      } finally {
        unlock()
        notifyResume()
      }
    },
  )
  const { handle, writer } = prepared
  let record = prepared.record
  const offset = record.bytes
  let pending: ArrayBuffer[] = []
  let buffered = 0
  let committedAt = performance.now()
  let disposed = false
  return {
    offset,
    ...(offset && { resumeExpiresAt: record.expiresAt }),
    async append(bytes) {
      pending.push(bytes)
      buffered += bytes.byteLength
      const last = record.bytes + buffered === info.size
      if (
        !last &&
        buffered < batchSize &&
        performance.now() - committedAt < 1000
      )
        return 0
      const size = last ? buffered : buffered - (buffered % ALIGNMENT)
      if (!size) return 0
      const buffer = new Uint8Array(buffered)
      let cursor = 0
      for (const part of pending) {
        buffer.set(new Uint8Array(part), cursor)
        cursor += part.byteLength
      }
      buffered -= size
      pending = buffered ? [buffer.buffer.slice(size)] : []
      const data = buffer.subarray(0, size)
      const digest = prefixDigest(hash, data)
      if (writer) await writer.write(data, record.bytes)
      const next = {
        ...record,
        bytes: record.bytes + size,
        expiresAt: Date.now() + RESUME_TTL,
      }
      await saveResume(
        next,
        { offset: record.bytes, size, digest },
        writer ? undefined : new Blob([data]),
      )
      record = next
      committedAt = performance.now()
      return size
    },
    async finish() {
      await writer?.close()
      const parts = handle ? [await handle.getFile()] : await blocks(record.id)
      return new File(parts, info.name, { type: info.type })
    },
    async dispose(keep) {
      if (disposed) return
      disposed = true
      pending = []
      try {
        try {
          await writer?.close()
        } finally {
          // A failed close must not turn an explicit cancellation into an
          // interruption with a still-usable checkpoint.
          if (!record.bytes || record.bytes === info.size)
            await eraseResume(record)
          else if (!keep) await revokeResume(record)
          else if (record.bytes > offset)
            await saveResume({ ...record, expiresAt: Date.now() + RESUME_TTL })
        }
      } finally {
        unlock()
        notifyResume()
      }
    },
  }
}
