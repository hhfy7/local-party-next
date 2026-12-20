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
import { restoreRooms, tick, shutdownRooms } from './state/roomLifecycle'
import { checkpointRooms } from './state/recovery'
import { settleClosures } from './admin/rooms'

// Build the same destination without copying arbitrary request text into HTML.
// A malformed session must never turn into a link to a later use of the room code.
function invitationPreview(
  host: string | undefined,
  roomId: string,
  sessions: string[],
) {
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?$/i.test(host))
    return ''
  if (!/^[a-z0-9]{5}$/i.test(roomId)) return ''
  const [session] = sessions
  if (
    sessions.length > 1 ||
    (session !== undefined && !/^[a-f0-9]{20}$/.test(session))
  )
    return ''

  // The HTTPS edge preserves Host. Never infer the origin from forwarded headers.
  const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
  const base = (loopback ? 'http://' : 'https://') + host + '/local-party/'
  if (!URL.canParse(base)) return ''
  const target = new URL('room/' + roomId.toUpperCase(), base)
  if (session) target.searchParams.set('session', session)
  return `<meta property="og:title" content="来一起看电影吧">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${target.href}">
    <meta property="og:site_name" content="Local Party">
    <meta property="og:locale" content="zh_CN">
    <meta property="og:description" content="打开 Local Party，和朋友同步播放，边看边聊。">
    <meta property="og:image" content="${new URL('invite.jpg', base).href}">
    <meta property="og:image:type" content="image/jpeg">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="晴海与灯塔">`
}

function serveClient(app: express.Express, dir: string) {
  const index = readFileSync(resolve(dir, 'index.html'), 'utf8')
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
  app.get('/local-party/admin', (_req, res) =>
    res.sendFile(resolve(dir, 'index.html')),
  )
  app.get('/local-party/room/:roomId', (req, res) => {
    const sessions = new URL(
      req.originalUrl,
      'http://localhost',
    ).searchParams.getAll('session')
    const preview = invitationPreview(
      req.get('host'),
      req.params.roomId,
      sessions,
    )
    res.type('html').send(index.replace('</head>', preview + '</head>'))
  })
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
  const app = express()
  app.disable('x-powered-by')
  if (clientDir) serveClient(app, clientDir)
  else app.get('/', (_req, res) => res.type('text').send('Local Party Server'))

  const journal = await openJournal(file)
  roomStore.setDraining(false)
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
  let maintenanceTimeout: NodeJS.Timeout | undefined
  app.post('/maintenance/checkpoint', async (_req, res) => {
    const saved = await checkpointRooms(journal)
    res
      .status(saved ? 200 : 503)
      .json({ activeRooms: roomStore.activeRoomCount() })
  })
  for (const action of ['drain', 'resume'] as const) {
    app.post('/maintenance/' + action, (_req, res) => {
      clearTimeout(maintenanceTimeout)
      roomStore.setDraining(action === 'drain')
      if (action === 'drain')
        maintenanceTimeout = setTimeout(
          () => roomStore.setDraining(false),
          120000,
        ).unref()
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
    // oxlint-disable-next-line no-unused-vars -- Express requires four parameters.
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

  restoreRooms(io, journal)
  const checkpoint = setInterval(() => void checkpointRooms(journal), 5000)
  const timer = setInterval(tick, 1000)
  async function close() {
    clearInterval(timer)
    clearInterval(checkpoint)
    clearTimeout(maintenanceTimeout)
    try {
      await shutdownRooms(io, journal)
    } finally {
      // A browser can leave a preconnected HTTP socket with no request.
      // Give in-flight responses time to finish before the process deadline.
      const idle = setTimeout(() => httpServer.closeAllConnections(), 1000)
      await io.close()
      clearTimeout(idle)
      await settleClosures()
      await journal.close()
    }
  }
  return { httpServer, close, journal }
}
