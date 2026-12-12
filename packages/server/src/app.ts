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
      res.json({ activeRooms: roomStore.activeRoomCount() })
    })
  }

  const httpServer = createServer(app)
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(
    httpServer,
    {
      serveClient: false,
    },
  )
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
  httpServer.listen(port, () =>
    console.log(`Server 正在运行在 http://localhost:${port}`),
  )
  process.once('SIGTERM', async () => {
    roomStore.setDraining(true)
    setTimeout(() => process.exit(1), 5000).unref()
    await close()
    process.exit(0)
  })
}
