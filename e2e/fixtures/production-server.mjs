import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))

export async function startProductionServer() {
  const require = createRequire(join(root, 'packages/server/package.json'))
  const express = require('express')
  const { createApplication } = require(
    join(root, 'packages/server/dist/application.js'),
  )
  const dir = await mkdtemp(join(tmpdir(), 'local-party-production-'))
  const cleanup = () => rm(dir, { recursive: true, force: true })
  const {
    app,
    httpServer: server,
    close,
  } = await createApplication(join(dir, 'admin.sqlite'), '').catch(
    async error => {
      await cleanup()
      throw error
    },
  )
  const dist = join(root, 'packages/client/dist')
  app.use('/local-party', express.static(dist))
  app.use(['/local-party/room', '/local-party/admin'], (_request, response) =>
    response.sendFile(join(dist, 'index.html')),
  )
  await new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    base: `http://127.0.0.1:${server.address().port}/local-party/`,
    close: async () => {
      try {
        await close()
      } finally {
        await cleanup()
      }
    },
  }
}
