import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))

export async function startProductionServer(
  database = ':memory:',
  clientDist = join(root, 'packages/client/dist'),
) {
  const dist = join(root, 'packages/server/dist')
  assert.deepEqual(await readdir(dist), ['app.cjs'])
  const require = createRequire(import.meta.url)
  const { createPartyServer } = require(join(dist, 'app.cjs'))
  const { httpServer, close } = await createPartyServer(
    clientDist,
    database,
    '',
  )
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', resolve)
  })
  return {
    base: `http://127.0.0.1:${httpServer.address().port}/local-party/`,
    close,
  }
}
