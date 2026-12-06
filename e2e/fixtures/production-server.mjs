import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))

export async function startProductionServer() {
  const require = createRequire(join(root, 'packages/server/package.json'))
  const express = require('express')
  const { Server } = require('socket.io')
  const { registerRoomHandlers } = require(
    join(root, 'packages/server/dist/socket/roomHandler.js'),
  )
  const { roomStore } = require(
    join(root, 'packages/server/dist/state/roomStore.js'),
  )
  const dist = join(root, 'packages/client/dist')
  const app = express()
  app.use('/local-party', express.static(dist))
  app.use('/local-party/room', (_request, response) =>
    response.sendFile(join(dist, 'index.html')),
  )
  const server = createServer(app)
  const io = new Server(server)
  io.on('connection', socket => registerRoomHandlers(io, socket))
  await new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    base: `http://127.0.0.1:${server.address().port}/local-party/`,
    async close() {
      await new Promise(resolve => io.close(resolve))
      for (const id of Object.keys(roomStore.getAllRooms()))
        roomStore.deleteRoom(id)
    },
  }
}
