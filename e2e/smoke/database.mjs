import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../fixtures/production-server.mjs'

const require = createRequire(import.meta.url)
const { Journal, createPartyServer } = require(
  join(root, 'packages/server/dist/app.cjs'),
)
const sessionId = 'b'.repeat(20)
const operation = 'c'.repeat(32)
const roomLogRef = 'd'.repeat(12)
const file =
  process.argv[2] === '--simulate-crash' ? process.argv[3] : undefined
if (file) {
  const journal = new Journal(file)
  await journal.start()
  const now = Date.now()
  await journal.create({
    session: {
      sessionId,
      roomLogRef,
      started: now,
      lastActive: now,
      ended: null,
      reason: null,
      peak: 1,
      together: null,
      gap: 0,
    },
  })
  await journal.intent({
    sessionId,
    operation,
    at: now,
    reason: 'maintenance',
    people: 1,
    tasks: 0,
    result: 'pending',
  })
  // Terminate the process with the SQLite worker still running, before a close result.
  process.exit(0)
}
const dir = await mkdtemp(join(tmpdir(), 'local-party-recovery-'))
try {
  const original = join(dir, 'original.sqlite')
  const snapshot = join(dir, 'snapshot.sqlite')
  const restored = join(dir, 'restored.sqlite')
  await assert.rejects(createPartyServer(dir, original, ''), /静态目录/)
  execFileSync(
    process.execPath,
    [import.meta.filename, '--simulate-crash', original],
    {
      timeout: 15000,
    },
  )
  const verify = async path => {
    const journal = new Journal(path)
    await journal.start()
    try {
      const page = await journal.history({
        sessionId,
        from: 0,
        to: Number.MAX_SAFE_INTEGER,
        offset: 0,
      })
      assert.equal(page.selected.roomLogRef, roomLogRef)
      assert.equal(page.selected.reason, 'interrupted')
      assert.equal(page.selected.ended, null)
      assert.equal(page.operations.length, 1)
      assert.equal((await journal.lookup(operation)).result, 'unknown')
    } finally {
      await journal.close()
    }
  }
  await verify(original)
  const backup = () =>
    execFileSync(
      process.execPath,
      [join(root, 'scripts/backup-admin.mjs'), original, snapshot],
      { stdio: 'pipe' },
    )
  backup()
  assert.throws(backup, /EEXIST/)
  await copyFile(snapshot, restored)
  await verify(restored)
  console.log('SQLite recovery and backup verified')
} finally {
  await rm(dir, { recursive: true, force: true })
}
