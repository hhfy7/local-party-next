import express from 'express'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerRoomHandlers } from './socket/roomHandler'
import { roomStore } from './state/roomStore'

import { openJournal, closeJournal } from './admin/journal'
import { adminRouter } from './admin/router'
import { tick, shutdownRooms } from './admin/rooms'

export async function createApplication(file?: string, hash?: string) {
  await openJournal(file)
  roomStore.setDraining(false)
  const app = express()
  app.get('/', (_req, res) => res.type('text').send('Local Party Server'))
  app.get('/health', (_req, res) =>
    res.json({
      ready: true,
      draining: roomStore.isDraining(),
      activeRooms: roomStore.activeRoomCount(),
    }),
  )
  for (const action of ['drain', 'resume'] as const) {
    app.post('/maintenance/' + action, (req, res) => {
      // Deployment control is available only to the backend container itself.
      if (
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
          req.socket.remoteAddress ?? '',
        )
      ) {
        res.sendStatus(403)
        return
      }
      roomStore.setDraining(action === 'drain')
      res.json({ activeRooms: roomStore.activeRoomCount() })
    })
  }

  const httpServer = createServer(app)
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer)
  io.on('connection', socket => registerRoomHandlers(io, socket))

  app.use('/api/admin', adminRouter(io, hash))
  const timer = setInterval(tick, 1000)
  return {
    app,
    httpServer,
    async close() {
      clearInterval(timer)
      await shutdownRooms(io)
      await new Promise<void>(resolve => io.close(() => resolve()))
      await closeJournal()
    },
  }
}
