import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))

// Keep the smoke tests on the bundled entry point while checking its source API.
export function productionBundle(): typeof import('../../packages/server/src/app.ts') {
  return createRequire(import.meta.url)(
    join(root, 'packages/server/dist/app.cjs'),
  )
}

export async function startProductionServer(
  database = ':memory:',
  clientDist = join(root, 'packages/client/dist'),
) {
  const dist = join(root, 'packages/server/dist')
  assert.deepEqual(await readdir(dist), ['app.cjs'])
  const { createPartyServer } = productionBundle()
  const { httpServer, close } = await createPartyServer(
    clientDist,
    database,
    '',
  )
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(0, '127.0.0.1', resolve)
  })
  const address = httpServer.address()
  assert.ok(address && typeof address !== 'string')
  return {
    base: `http://127.0.0.1:${address.port}/local-party/`,
    close,
  }
}
