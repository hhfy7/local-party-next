import { parentPort, workerData } from 'node:worker_threads'
import { database } from './database'
import type { Request } from './messages'

export function runWorker() {
  const run = database(workerData)
  // Do not let an already queued update overtake a failed write during recovery.
  let paused = false
  parentPort!.on(
    'message',
    ({ id, request }: { id: number; request: Request }) => {
      try {
        if (paused && ['save', 'create', 'intent'].includes(request.kind))
          throw Error('数据库暂时不可写')
        const value = run(request)
        if (request.kind === 'probe') paused = false
        parentPort!.postMessage({ id, value })
      } catch (error) {
        paused = true
        parentPort!.postMessage({
          id,
          error: error instanceof Error ? error.message : 'SQLite 错误',
        })
      }
    },
  )
}
