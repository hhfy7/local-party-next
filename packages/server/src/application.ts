import compression from 'compression'
import express from 'express'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve, sep } from 'node:path'
import { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerRoomHandlers } from './socket/roomHandler'
import { log } from './logger'
import { roomStore } from './state/roomStore'

import { openJournal, databasePath } from './storage/journal'
import { adminRouter } from './admin/router'
import { tick, shutdownRooms } from './state/roomLifecycle'
import { settleClosures } from './admin/rooms'

function serveClient(app: express.Express, dir: string) {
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
  app.get(['/local-party/room/:roomId', '/local-party/admin'], (_req, res) =>
    res.sendFile(resolve(dir, 'index.html')),
  )
}

export async function createPartyServer(
  clientDir?: string,
  file = databasePath(),
  hash?: string,
) {
  if (
    clientDir &&
    file !== ':memory:' &&
    resolve(file).startsWith(resolve(clientDir) + sep)
  )
    throw Error('数据库必须存放在前端静态目录以外')
  const clientBuild = clientDir
    ? readFileSync(resolve(clientDir, 'build-time.txt'), 'utf8')
    : null
  const journal = await openJournal(file)
  roomStore.setDraining(false)
  const app = express()
  app.disable('x-powered-by')
  if (clientDir) serveClient(app, clientDir)
  else app.get('/', (_req, res) => res.type('text').send('Local Party Server'))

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
      ...journal.health,
      canCreateRoom: !roomStore.isDraining() && journal.writable,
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
    registerRoomHandlers(io, socket, journal)
  })

  app.use('/api/admin', adminRouter(io, journal, hash))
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

  const timer = setInterval(tick, 1000)
  async function close() {
    clearInterval(timer)
    await shutdownRooms(io)
    await io.close()
    await settleClosures()
    await journal.close()
  }
  return { httpServer, close, journal }
}
