import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { runWorker } from './storage/worker'
import { createPartyServer } from './application'
import { log } from './logger'
import { roomStore } from './state/roomStore'
export { createPartyServer }
/** @public Production smoke tests load Journal from dist/app.cjs. */
export { Journal } from './storage/journal'

async function main() {
  // Source runs in the workspace. The standalone bundle uses its launch directory.
  const envFile = __filename.endsWith('.ts')
    ? resolve(__dirname, '../../../.env')
    : '.env'
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const { httpServer, close, journal } = await createPartyServer(
    process.env.CLIENT_DIST,
  )
  const port = Number(process.env.PORT || 4000)
  httpServer.once('error', (error: NodeJS.ErrnoException) => {
    log('server.listen_failed', { code: error.code })
    stop(1)
  })
  httpServer.listen(
    port,
    process.env.LP_TEST_LOOPBACK ? '127.0.0.1' : undefined,
    () => {
      const address = httpServer.address()
      const commit = process.env.GIT_COMMIT_HASH ?? ''
      log('server.listening', {
        port: typeof address === 'object' ? address?.port : undefined,
        commit: /^[a-f0-9]{40}$/.test(commit) ? commit : undefined,
        client: !!process.env.CLIENT_DIST,
      })
    },
  )
  let stopping = false
  function stop(code: number) {
    if (stopping) return
    stopping = true
    roomStore.setDraining(true)
    log('server.stopping', { activeRooms: roomStore.activeRoomCount() })
    setTimeout(() => {
      log('server.stop_timeout', journal.health)
      process.exit(1)
    }, 5000).unref()
    void close().then(
      () => {
        log('server.stopped')
        process.stdout.write('', () => process.exit(code))
      },
      () => process.exit(1),
    )
  }
  process.once('SIGTERM', () => stop(0))
  process.once('SIGINT', () => stop(0))
}
if (!isMainThread) runWorker()
else if (require.main === module)
  main().catch(error => {
    log('server.start_failed', { code: error.code })
    process.exitCode = 1
  })
