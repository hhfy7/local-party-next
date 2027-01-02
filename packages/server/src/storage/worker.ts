import { parentPort, workerData } from 'node:worker_threads'
import { database } from './database'
import { SnapshotError } from './snapshots'
import { UnsupportedSchema } from './migrations'
import type { Request } from './messages'

// SQLite extended codes carry the primary result in the low byte.
// Never send an exception, path, SQL string or input data across this boundary.
function category(error: unknown) {
  if (!(error instanceof Error)) return 'unknown'
  if (error instanceof SnapshotError) return 'room_snapshot'
  if (error instanceof UnsupportedSchema) return 'schema'
  const { code, errcode } = error as NodeJS.ErrnoException & {
    errcode?: number
  }
  if (code === 'EACCES' || code === 'EPERM') return 'permission'
  if (code === 'ENOSPC') return 'full'
  switch ((errcode ?? 0) & 255) {
    case 5:
    case 6:
      return 'locked'
    case 8:
      return 'readonly'
    case 10:
      return 'io'
    case 11:
    case 26:
      return 'corrupt'
    case 13:
      return 'full'
    case 14:
      return 'open'
    case 19:
      return 'constraint'
    default:
      return 'unknown'
  }
}

export function runWorker() {
  let run: ReturnType<typeof database>
  let paused = false
  parentPort!.on(
    'message',
    ({ id, request }: { id: number; request: Request }) => {
      try {
        if (request.kind === 'start') run = database(workerData)
        if (
          paused &&
          ['save', 'create', 'intent', 'checkpoint', 'configure'].includes(
            request.kind,
          )
        ) {
          parentPort!.postMessage({ id, error: 'paused' })
          return
        }
        const value = run(request)
        if (request.kind === 'probe') paused = false
        parentPort!.postMessage({ id, value })
      } catch (error) {
        paused = true
        parentPort!.postMessage({ id, error: category(error) })
      }
    },
  )
}
