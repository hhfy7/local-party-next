import type { TransferFileInfo } from '@local-party/shared'

// One possible unfinished receive per member and media revision. The contents
// and both stable identities are checked again before reusing any bytes.
export interface ResumeScope {
  instanceId: string
  receiver: string
  sender: string
  revision: number
}

export interface ResumeRecord extends ResumeScope {
  id: string
  transferId: string
  size: number
  sha256: string
  disk: boolean
  bytes: number
  expiresAt: number
}

export type ResumeVersion = Pick<ResumeRecord, 'id' | 'transferId' | 'bytes'>

// An older card must not overwrite progress made in another tab.
export function sameVersion(current: ResumeRecord, seen: ResumeVersion) {
  return (
    current.id === seen.id &&
    current.transferId === seen.transferId &&
    current.bytes === seen.bytes
  )
}

export interface Segment {
  offset: number
  size: number
  digest: string
}

export const RESUME_TTL = 30 * 60_000
export const ALIGNMENT = 1024
const database = 'local-party-resume'
const stores = ['files', 'segments', 'blocks']
const key = (scope: ResumeScope) =>
  JSON.stringify([scope.instanceId, scope.receiver, scope.revision])
const range = (id: string, from = 0) =>
  IDBKeyRange.bound([id, from], [id, Number.MAX_SAFE_INTEGER])

export function matchesResume(
  record: ResumeRecord,
  scope: ResumeScope,
  file: Pick<TransferFileInfo, 'size' | 'sha256'>,
) {
  return (
    key(record) === key(scope) &&
    record.sender === scope.sender &&
    record.size === file.size &&
    record.sha256 === file.sha256
  )
}

// If the manifest and bytes are both unwritable, keep a denial marker
// outside IndexedDB until a later cleanup can finish. No room/file metadata.
const cancelled = new Set<string>()
const marker = (id: string) => 'local-party-discard:' + id
function revoked(id: string) {
  if (cancelled.has(id)) return true
  try {
    return localStorage.getItem(marker(id)) === '1'
  } catch {
    return false
  }
}
export function canResume(record: ResumeRecord, now = Date.now()) {
  return (
    Number.isSafeInteger(record.expiresAt) &&
    record.expiresAt > now &&
    Number.isSafeInteger(record.bytes) &&
    record.bytes > 0 &&
    record.bytes < record.size &&
    record.bytes % ALIGNMENT === 0 &&
    !revoked(record.id)
  )
}

export function supportsResume() {
  try {
    return !!navigator.locks && !!globalThis.indexedDB
  } catch {
    return false
  }
}

let opening: Promise<IDBDatabase> | undefined
async function open() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(database, 1)
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name)
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = db.onclose = () => {
          db.close()
          opening = undefined
        }
        resolve(db)
      }
    }).catch(error => {
      opening = undefined
      throw error
    })
  }
  return opening
}

// Some browsers expose an IndexedDB factory but block opening a database.
// The old single-page sink can still work there.
export async function canOpenResumeStore() {
  if (!supportsResume()) return false
  return open().then(
    () => true,
    () => false,
  )
}

async function read<T>(
  store: string,
  query: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const request = query(db.transaction(store).objectStore(store))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// Never acknowledge the offset before the digest, data and manifest commit.
async function write(change: (tx: IDBTransaction) => void) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    try {
      change(tx)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

export const listResumes = () =>
  read<ResumeRecord[]>('files', store => store.getAll())

export function findResume(scope: ResumeScope) {
  return read<ResumeRecord | undefined>('files', store => store.get(key(scope)))
}
export const segments = (id: string) =>
  read<Segment[]>('segments', store => store.getAll(range(id)))
export const block = (id: string, offset: number) =>
  read<Blob | undefined>('blocks', store => store.get([id, offset]))
export const blocks = (id: string) =>
  read<Blob[]>('blocks', store => store.getAll(range(id)))

export async function saveResume(
  record: ResumeRecord,
  segment?: Segment,
  data?: Blob,
) {
  await write(tx => {
    if (segment) {
      const index = [record.id, segment.offset]
      if (data) tx.objectStore('blocks').add(data, index)
      tx.objectStore('segments').add(segment, index)
    }
    tx.objectStore('files').put(record, key(record))
  })
  // A tab can disappear without a pagehide or a final dispose. Wake the
  // other cleaners on registration and handover, not on every checkpoint.
  if (!record.bytes || record.bytes === record.size) channel?.postMessage(null)
}

export async function probeBlocks(id: string) {
  // With add + delete in one transaction, WebKit can later return the probe
  // bytes for the first video block. An interrupted probe is an orphan block.
  const index = [id, 0]
  await write(tx =>
    tx.objectStore('blocks').add(new Blob([new Uint8Array(1)]), index),
  )
  await write(tx => tx.objectStore('blocks').delete(index))
}

export function rewind(record: ResumeRecord) {
  return write(tx => {
    const suffix = range(record.id, record.bytes)
    tx.objectStore('segments').delete(suffix)
    tx.objectStore('blocks').delete(suffix)
    tx.objectStore('files').put(record, key(record))
  })
}

export const temporaryLockName = (id: string) => `local-party-transfer:${id}`
export const isTemporaryId = (id: string) => /^[a-f0-9]{32}$/.test(id)

export async function diskDirectory(create = true) {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(
    'local-party-transfers',
    { create },
  )
}

function diskName(id: string) {
  // Separate namespace from the non-resumable writable stream cleaner.
  if (!isTemporaryId(id)) throw new Error('无效的暂存文件')
  return 'resume-' + id
}

export async function diskFile(record: ResumeRecord, create: boolean) {
  return (await diskDirectory(create)).getFileHandle(diskName(record.id), {
    create,
  })
}

// Avoid offering a missing file. This only checks the first segment's
// availability. A fresh invitation and a full prefix check are still required.
export async function hasResumeData(record: ResumeRecord) {
  const first = await read<Segment | undefined>('segments', store =>
    store.get([record.id, 0]),
  )
  if (!first || first.size <= 0 || first.size > record.bytes) return false
  if (!record.disk) return (await block(record.id, 0))?.size === first.size
  try {
    const handle = await diskFile(record, false)
    return (await handle.getFile()).size >= first.size
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError')
      return false
    throw error
  }
}

// The caller holds the lease through verification, writing and playback.
// Keep the manifest on a failed disk deletion so a later sweep can retry.
export async function eraseResume(record: ResumeRecord) {
  if (record.disk) {
    try {
      await (await diskDirectory()).removeEntry(diskName(record.id))
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError'))
        throw error
    }
  }
  await write(tx => {
    tx.objectStore('blocks').delete(range(record.id))
    tx.objectStore('segments').delete(range(record.id))
    tx.objectStore('files').delete(key(record))
  })
  if (revoked(record.id)) {
    cancelled.delete(record.id)
    try {
      localStorage.removeItem(marker(record.id))
    } catch {
      // Storage may be disabled. The data has already been deleted.
    }
  }
}

// Called with the scope lock. A cancelled partial must not become resumable
// again if the physical file is busy. Try deletion even if the index is full.
export async function revokeResume(record: ResumeRecord) {
  try {
    if (canResume(record)) {
      try {
        await saveResume({ ...record, expiresAt: 0 })
      } catch {
        cancelled.add(record.id)
        try {
          localStorage.setItem(marker(record.id), '1')
        } catch {
          // The current page can still deny reuse while deletion retries.
        }
      }
    }
    await eraseResume(record)
  } finally {
    channel?.postMessage(null)
  }
}

export const resumeLockName = (scope: ResumeScope) =>
  temporaryLockName('resume:' + key(scope))

// A file without a manifest no longer tells us which room lock protects
// it. Keep a shared lease until the receiver (including playback) lets go.
// Only a scan with actual orphan candidates needs the exclusive lease.
export const orphanLock = temporaryLockName('orphans')

export function lockResume(scope: ResumeScope) {
  return new Promise<(() => void) | null>((resolve, reject) => {
    void navigator.locks
      .request(orphanLock, { mode: 'shared' }, () =>
        navigator.locks.request(
          resumeLockName(scope),
          { ifAvailable: true },
          lock => {
            if (!lock) return resolve(null)
            return new Promise<void>(release => resolve(release))
          },
        ),
      )
      .catch(reject)
  })
}

const updates = new EventTarget()
export function notifyResume() {
  updates.dispatchEvent(new Event('change'))
}
export function onResumeChange(handler: () => void) {
  updates.addEventListener('change', handler)
  return () => updates.removeEventListener('change', handler)
}

// Other tabs need only a signal to re-read their own cards, never file details.
let channel: BroadcastChannel | undefined
export function observeOtherTabs() {
  channel = changeChannel()
  if (channel) channel.onmessage = notifyResume
  return () => {
    channel?.close()
    channel = undefined
  }
}

function changeChannel() {
  try {
    return new BroadcastChannel('local-party-resume-removed')
  } catch {
    return undefined
  }
}

export function notifyRemoved() {
  notifyResume()
  channel?.postMessage(null)
}

export async function discardResume(record: ResumeRecord) {
  const unlock = await lockResume(record)
  if (!unlock) return false
  try {
    const current = await findResume(record)
    if (!current || !sameVersion(current, record)) return false
    await revokeResume(current)
    return true
  } finally {
    unlock()
    notifyResume()
  }
}

// The key is [file id, byte offset]. Jump directly to the next file,
// even when a large transfer has thousands of Blob records.
export async function segmentOwners(store: 'blocks' | 'segments') {
  const db = await open()
  return new Promise<string[]>((resolve, reject) => {
    const ids: string[] = []
    const query = db.transaction(store).objectStore(store).openKeyCursor()
    query.onerror = () => reject(query.error)
    query.onsuccess = () => {
      const cursor = query.result
      if (!cursor) return resolve(ids)
      const pair = cursor.key
      if (
        !Array.isArray(pair) ||
        typeof pair[0] !== 'string' ||
        typeof pair[1] !== 'number'
      )
        return cursor.continue()
      if (isTemporaryId(pair[0])) ids.push(pair[0])
      // Arrays sort after all numeric offsets.
      cursor.continue([pair[0], []])
    }
  })
}

export function eraseOrphanSegments(id: string) {
  return write(tx => {
    tx.objectStore('blocks').delete(range(id))
    tx.objectStore('segments').delete(range(id))
  })
}
