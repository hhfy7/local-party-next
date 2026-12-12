import 'dotenv/config'
import compression from 'compression'
import express from 'express'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerRoomHandlers } from './socket/roomHandler'
import { roomStore } from './state/roomStore'
import { log } from './logger'

function serveClient(app: express.Express, dir?: string) {
  if (!dir) {
    app.get('/', (_req, res) => res.type('text').send('Local Party Server'))
    return null
  }
  const buildTime = readFileSync(resolve(dir, 'build-time.txt'), 'utf8')
  app.get('/', (_req, res) => res.redirect(301, '/local-party/'))
  app.use('/local-party', compression())
  app.use(
    '/local-party/assets',
    express.static(resolve(dir, 'assets'), { immutable: true, maxAge: '1y' }),
  )
  app.use('/local-party', (_req, res, next) => {
    res.set('Cache-Control', 'no-cache')
    next()
  })
  app.use('/local-party', express.static(dir))
  app.get('/local-party/room/:roomId', (_req, res) =>
    res.sendFile(resolve(dir, 'index.html')),
  )
  return buildTime
}

export function createPartyServer(clientDir?: string) {
  const app = express()
  app.disable('x-powered-by')
  const clientBuild = serveClient(app, clientDir)

  app.use(['/health', '/maintenance'], (req, res, next) => {
    // Only the container itself can inspect room counts or control draining.
    if (
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
        req.socket.remoteAddress ?? '',
      )
    ) {
      res.sendStatus(403)
      return
    }
    next()
  })
  app.get('/health', (_req, res) =>
    res.json({
      ready: true,
      draining: roomStore.isDraining(),
      activeRooms: roomStore.activeRoomCount(),
    }),
  )
  for (const action of ['drain', 'resume'] as const) {
    app.post('/maintenance/' + action, (_req, res) => {
      roomStore.setDraining(action === 'drain')
      const activeRooms = roomStore.activeRoomCount()
      log('server.maintenance', { action, activeRooms })
      res.json({ activeRooms })
    })
  }

  // Express's default error output may include the full invitation URL.
  const handleError: express.ErrorRequestHandler = (
    error,
    _req,
    res,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express requires four parameters.
    _next,
  ) => {
    const status = error?.status ?? error?.statusCode
    const code =
      Number.isInteger(status) && status >= 400 && status < 600 ? status : 500
    if (code >= 500) log('http.failed', { status: code })
    if (res.headersSent) res.destroy()
    else res.sendStatus(code)
  }
  app.use(handleError)

  const httpServer = createServer(app)
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(
    httpServer,
    {
      serveClient: false,
    },
  )
  io.engine.on('connection_error', error => {
    log('socket.handshake_failed', { code: error.code })
  })
  io.on('connection', socket => {
    if (clientBuild !== null) socket.emit('client_build', clientBuild)
    registerRoomHandlers(io, socket)
  })

  async function close() {
    await io.close()
    for (const id of Object.keys(roomStore.getAllRooms()))
      roomStore.deleteRoom(id)
  }
  return { httpServer, close }
}

if (require.main === module) {
  const { httpServer, close } = createPartyServer(process.env.CLIENT_DIST)
  const port = process.env.PORT || 4000
  httpServer.once('error', (error: NodeJS.ErrnoException) => {
    log('server.listen_failed', { code: error.code })
    process.exitCode = 1
  })
  httpServer.listen(port, () => {
    const address = httpServer.address()
    const commit = process.env.GIT_COMMIT_HASH ?? ''
    log('server.listening', {
      port: typeof address === 'object' ? address?.port : undefined,
      commit: /^[a-f0-9]{40}$/.test(commit) ? commit : undefined,
      client: !!process.env.CLIENT_DIST,
    })
  })
  process.once('SIGTERM', async () => {
    roomStore.setDraining(true)
    log('server.stopping', { activeRooms: roomStore.activeRoomCount() })
    setTimeout(() => {
      log('server.stop_timeout')
      process.exit(1)
    }, 5000).unref()
    await close()
    log('server.stopped')
    // Flush the final line before exiting, even if a provider request is pending.
    process.stdout.write('', () => process.exit(0))
  })
}
