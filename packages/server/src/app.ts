import express from 'express'
import { createServer } from 'node:http'
import 'dotenv/config'
import { Server } from 'socket.io'
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@local-party/shared/src/types'
import { registerRoomHandlers } from './socket/roomHandler'

const app = express()
app.get('/', (_req, res) => res.type('text').send('Local Party Server'))

const httpServer = createServer(app)
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer)
io.on('connection', socket => registerRoomHandlers(io, socket))

const port = process.env.PORT || 4000
httpServer.listen(port, () =>
  console.log(`Server 正在运行在 http://localhost:${port}`),
)
