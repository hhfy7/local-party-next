import {
  RESUME_TTL,
  canResume,
  diskDirectory,
  eraseOrphanSegments,
  eraseResume,
  findResume,
  isTemporaryId,
  listResumes,
  lockResume,
  notifyResume,
  observeOtherTabs,
  onResumeChange,
  orphanLock,
  revokeResume,
  sameVersion,
  segmentOwners,
  supportsResume,
  type ResumeRecord,
} from './resumeStore'

const RETRY_MS = 60_000

async function collectOrphans(records: ResumeRecord[]) {
  const known = new Set(records.map(r => r.id))
  const chunks = new Set(
    [
      ...(await segmentOwners('blocks')),
      ...(await segmentOwners('segments')),
    ].filter(id => !known.has(id)),
  )
  const files = new Set<string>()
  let complete = true
  let dir: FileSystemDirectoryHandle | undefined
  if (typeof navigator.storage?.getDirectory === 'function') {
    try {
      dir = await diskDirectory(false)
      for await (const entry of dir.values()) {
        const id = entry.name.slice('resume-'.length)
        if (
          entry.kind === 'file' &&
          entry.name.startsWith('resume-') &&
          isTemporaryId(id) &&
          !known.has(id)
        )
          files.add(id)
      }
    } catch (error) {
      // OPFS may be blocked even when the fallback IndexedDB sink works.
      if (!(error instanceof DOMException && error.name === 'NotFoundError'))
        complete = false
    }
  }
  if (!chunks.size && !files.size) return complete
  return navigator.locks.request(
    orphanLock,
    { ifAvailable: true },
    async lock => {
      if (!lock) return false
      // A different tab may have registered these names after enumeration.
      // Never infer orphanhood from an unavailable index.
      for (const { id } of await listResumes()) {
        chunks.delete(id)
        files.delete(id)
      }
      // An inaccessible entry must not block all later entries on every run.
      for (const id of chunks) {
        try {
          await eraseOrphanSegments(id)
        } catch {
          complete = false
        }
      }
      for (const id of files) {
        try {
          await dir?.removeEntry('resume-' + id)
        } catch {
          complete = false
        }
      }
      return complete
    },
  )
}

// Keep early invalidation requests if listing or locking failed. Their
// cutoff excludes new progress after re-entering the same screening.
const pending = new Map<(record: ResumeRecord) => boolean, number>()
export function forgetResumes(
  instanceId: string,
  receiver: string,
  beforeRevision?: number,
) {
  if (!supportsResume()) return
  const until = Date.now() + RESUME_TTL
  pending.set(
    record =>
      record.instanceId === instanceId &&
      record.receiver === receiver &&
      (beforeRevision === undefined || record.revision < beforeRevision) &&
      record.expiresAt <= until,
    until,
  )
  notifyResume()
}

async function sweep() {
  const jobs = new Set(pending.keys())
  const records = await listResumes()
  const retry = new Set<(record: ResumeRecord) => boolean>()
  let next = Infinity
  for (const record of records) {
    const early = [...jobs].filter(matches => matches(record))
    if (!early.length && canResume(record)) {
      next = Math.min(next, record.expiresAt)
      continue
    }
    let unlock: (() => void) | null = null
    try {
      unlock = await lockResume(record)
      if (unlock) {
        const current = await findResume(record)
        if (!current) continue
        if (!canResume(current)) await eraseResume(current)
        else if (
          early.length &&
          sameVersion(current, record) &&
          current.expiresAt === record.expiresAt
        )
          await revokeResume(current)
        else next = Math.min(next, current.expiresAt)
        continue
      }
    } catch {
      // Temporary lock or storage error. Do not change the actual deadline.
    } finally {
      unlock?.()
    }
    // Even an empty or fully written file may outlive a crashed owner.
    next = Math.min(next, Date.now() + RETRY_MS)
    for (const job of early) retry.add(job)
  }
  for (const job of jobs) {
    if (!retry.has(job) || pending.get(job)! <= Date.now()) pending.delete(job)
  }
  if (!(await collectOrphans(records)))
    next = Math.min(next, Date.now() + RETRY_MS)
  return next
}

// One in-flight scan and at most one queued rescan per page. An enumeration
// failure must still schedule work, even if it was the first scan on startup.
export function startResumeCleanup() {
  if (!supportsResume()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let scanning = false
  let queued = false
  let stopped = false
  function schedule() {
    clearTimeout(timer)
    if (scanning) {
      queued = true
      return
    }
    scanning = true
    void sweep()
      .catch(() => Date.now() + RETRY_MS)
      .then(next => {
        scanning = false
        if (stopped) return
        if (queued) {
          queued = false
          schedule()
        } else if (Number.isFinite(next)) {
          timer = setTimeout(
            schedule,
            Math.min(RESUME_TTL, Math.max(0, next - Date.now())),
          )
        }
      })
  }
  const disconnect = observeOtherTabs()
  const unsubscribe = onResumeChange(schedule)
  window.addEventListener('pageshow', schedule)
  document.addEventListener('visibilitychange', schedule)
  schedule()
  return () => {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('pageshow', schedule)
    document.removeEventListener('visibilitychange', schedule)
    disconnect()
    unsubscribe()
  }
}
