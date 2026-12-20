import type { TransferFileInfo } from '@local-party/shared'
import type { Sink } from './FileReceiver'

const prefix = 'local-party-incoming-'
const blockSize = 1024 ** 2

function discard(name: string) {
  const deletion = indexedDB.deleteDatabase(name)
  deletion.onsuccess = () => {
    try {
      localStorage.removeItem(name)
    } catch {
      /* Storage disabled. */
    }
  }
}

export async function listIndexedTransfers() {
  const entries = await indexedDB.databases?.().catch(() => undefined)
  const names = entries
    ? entries.map(entry => entry.name)
    : Object.keys(localStorage)
  return names.filter(
    (name): name is string =>
      !!name?.startsWith(prefix) &&
      /^[a-f0-9]{32}$/.test(name.slice(prefix.length)),
  )
}

export async function cleanIndexedTransfers() {
  if (!globalThis.indexedDB) return
  // Deletion waits for an active owner's connection to close. A crashed tab releases it.
  for (const name of await listIndexedTransfers()) discard(name)
}

export async function indexedSink(
  info: TransferFileInfo,
  id: string,
): Promise<Sink> {
  const factory = globalThis.indexedDB
  if (!factory)
    throw new DOMException('IndexedDB unavailable', 'NotSupportedError')
  const name = prefix + id
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(name, 1)
    open.onupgradeneeded = () =>
      open.result.createObjectStore('blocks', { autoIncrement: true })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  // Older browsers lack databases(). Keep one discoverable key per transfer.
  if (!factory.databases) {
    try {
      localStorage.setItem(name, '1')
    } catch {
      /* Storage disabled. */
    }
  }
  let pending: ArrayBuffer[] = []
  let buffered = 0
  let total = 0
  const dispose = async () => {
    pending = []
    db.close()
    discard(name)
  }
  // Verify actual Blob write support before accepting the offer.
  async function write(blob: Blob, probe = false) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('blocks', 'readwrite')
      const blocks = tx.objectStore('blocks')
      blocks.add(blob)
      if (probe) blocks.clear()
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  }
  try {
    await write(new Blob([new Uint8Array(1)]), true)
  } catch (error) {
    await dispose()
    throw error
  }
  // Small or slow chunks must advance the sender's window well before its
  // stall timeout. Keep the fast path batched, never ack an open transaction.
  let committedAt = performance.now()
  return {
    async append(bytes) {
      pending.push(bytes)
      total += bytes.byteLength
      buffered += bytes.byteLength
      if (
        buffered < blockSize &&
        total !== info.size &&
        performance.now() - committedAt < 1000
      )
        return 0
      const count = buffered
      await write(new Blob(pending))
      committedAt = performance.now()
      pending = []
      buffered = 0
      return count
    },
    async finish() {
      // Compose ordered Blob handles without reading the movie back into JS memory.
      const parts: Blob[] = []
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('blocks')
        const cursor = tx.objectStore('blocks').openCursor()
        cursor.onsuccess = () => {
          const entry = cursor.result
          if (!entry) return
          parts.push(entry.value as Blob)
          entry.continue()
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      return new File(parts, info.name, { type: info.type })
    },
    dispose,
  }
}
