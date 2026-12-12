import 'dotenv/config'
import { isMainThread } from 'node:worker_threads'
import { runWorker } from './admin/worker'
import { createPartyServer } from './application'
export { createPartyServer }
export { Journal } from './admin/journal'

async function main() {
  const service = await createPartyServer(process.env.CLIENT_DIST)
  const port = Number(process.env.PORT || 4000)
  service.httpServer.listen(
    port,
    process.env.LP_TEST_LOOPBACK ? '127.0.0.1' : undefined,
    () => console.log(`Server 正在运行在 http://localhost:${port}`),
  )
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    setTimeout(() => process.exit(1), 5000).unref()
    void service.close().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
if (!isMainThread) runWorker()
else if (require.main === module)
  main().catch(error => {
    console.error('场次记录服务启动失败', error.message)
    process.exit(1)
  })
