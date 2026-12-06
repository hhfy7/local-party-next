import express from 'express'
import { createServer } from 'node:http'
import 'dotenv/config'
import { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared'
import { registerRoomHandlers } from './socket/roomHandler'
import { roomStore } from './state/roomStore'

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

const port = process.env.PORT || 4000
httpServer.listen(port, () =>
  console.log(`Server 正在运行在 http://localhost:${port}`),
)

process.once('SIGTERM', () => {
  roomStore.setDraining(true)
  io.close(() => {
    for (const id of Object.keys(roomStore.getAllRooms()))
      roomStore.deleteRoom(id)
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 5000).unref()
})
