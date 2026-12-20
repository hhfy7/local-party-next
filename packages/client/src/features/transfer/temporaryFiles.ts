import { listIndexedTransfers } from './indexedSink'
import {
  blocks,
  diskDirectory,
  diskFile,
  eraseResume,
  findResume,
  isTemporaryId,
  listResumes,
  matchesResume,
  notifyRemoved,
  orphanLock,
  resumeLockName,
  sameVersion,
  temporaryLockName,
  type ResumeRecord,
} from './resumeStore'

type Candidate =
  | { size: number; record: ResumeRecord }
  | { size: number; file: FileSystemFileHandle; modified: number }

export interface TemporaryUsage {
  total: number
  reclaimable: number
  incomplete: boolean
  candidates: Candidate[]
}

function missing(error: unknown) {
  return error instanceof DOMException && error.name === 'NotFoundError'
}

// A failed commit can leave a longer file than the last acknowledged offset.
// Read file/Blob sizes only, without hashing or loading the video contents.
async function resumeBytes(record: ResumeRecord) {
  if (record.disk) {
    const file = await diskFile(record, false)
    return (await file.getFile()).size
  }
  return (await blocks(record.id)).reduce((sum, part) => sum + part.size, 0)
}

export async function inspectTemporaryStorage(): Promise<TemporaryUsage> {
  const usage: TemporaryUsage = {
    total: 0,
    reclaimable: 0,
    incomplete: false,
    candidates: [],
  }
  // Inspection must not compete with a receiver for the exclusive lock.
  const { held, pending } = await navigator.locks.query()
  if (!held || !pending) throw new Error('无法确认暂存占用状态')
  const busy = new Set([...held, ...pending].map(lock => lock.name))
  function include(candidate: Candidate, lock: string) {
    usage.total += candidate.size
    if (!candidate.size || busy.has(lock)) return
    usage.reclaimable += candidate.size
    usage.candidates.push(candidate)
  }

  let listed = false
  const known = new Set<string>()
  try {
    for (const record of await listResumes()) {
      if (!isTemporaryId(record.id)) {
        usage.incomplete = true
        continue
      }
      known.add('resume-' + record.id)
      try {
        include(
          { record, size: await resumeBytes(record) },
          resumeLockName(record),
        )
      } catch (error) {
        if (!missing(error)) usage.incomplete = true
      }
    }
    listed = true
    // Single-page IndexedDB sinks have only a live connection, no Web Lock.
    // Opening one behind a pending database deletion can wait indefinitely.
    if ((await listIndexedTransfers()).length) usage.incomplete = true
  } catch {
    usage.incomplete = true
  }
  if (!navigator.storage?.getDirectory) return usage
  try {
    const directory = await diskDirectory(false)
    for await (const file of directory.values()) {
      if (file.kind !== 'file' || known.has(file.name)) continue
      const orphan = /^resume-[a-f0-9]{32}$/.test(file.name)
      if (orphan ? !listed : !isTemporaryId(file.name)) continue
      try {
        const { size, lastModified } = await file.getFile()
        include(
          { file, size, modified: lastModified },
          orphan ? orphanLock : temporaryLockName(file.name),
        )
      } catch (error) {
        if (!missing(error)) usage.incomplete = true
      }
    }
  } catch (error) {
    if (!missing(error)) usage.incomplete = true
  }
  return usage
}

async function removeUnchanged(candidate: Candidate) {
  if ('record' in candidate) {
    const { record, size } = candidate
    const current = await findResume(record)
    if (
      !current ||
      !sameVersion(current, record) ||
      !matchesResume(current, record, record) ||
      current.disk !== record.disk ||
      current.expiresAt !== record.expiresAt ||
      (await resumeBytes(current)) !== size
    )
      return false
    await eraseResume(current)
  } else {
    if (
      candidate.file.name.startsWith('resume-') &&
      (await listResumes()).some(r => 'resume-' + r.id === candidate.file.name)
    )
      return false
    const directory = await diskDirectory(false)
    const current = await directory.getFileHandle(candidate.file.name)
    if (!(await current.isSameEntry(candidate.file))) return false
    const file = await current.getFile()
    if (
      file.size !== candidate.size ||
      file.lastModified !== candidate.modified
    )
      return false
    await directory.removeEntry(current.name)
  }
  return true
}

// Only revisit the exact files shown at confirmation. A fresh scan might
// include new transfers the user never agreed to discard.
export async function clearTemporaryStorage(usage: TemporaryUsage) {
  const result = { removed: 0, skipped: 0, failed: 0 }
  for (const candidate of usage.candidates) {
    const name =
      'record' in candidate
        ? resumeLockName(candidate.record)
        : candidate.file.name.startsWith('resume-')
          ? orphanLock
          : temporaryLockName(candidate.file.name)
    try {
      const removed = await navigator.locks.request(
        name,
        { ifAvailable: true },
        async lock => !!lock && removeUnchanged(candidate),
      )
      if (removed) result.removed += candidate.size
      else result.skipped++
    } catch (error) {
      if (missing(error)) result.skipped++
      else result.failed++
    }
  }
  if (usage.candidates.length) notifyRemoved()
  return result
}
