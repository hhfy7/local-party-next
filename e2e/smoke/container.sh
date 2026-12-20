#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
tag="${1:-local}"
password=$(node -p "require('node:crypto').randomBytes(32).toString('base64url')")
LP_ADMIN_HASH=$(printf '%s' "$password" | node scripts/admin-key.mjs hash)
export LP_ADMIN_HASH
printf '%s' "$password" | node scripts/admin-key.mjs verify
volume=$(docker volume create)
id=
cleanup() {
  wait # Reap the isolated disk test even if container startup fails.
  if [[ -n "$id" ]]; then docker rm -f "$id" >/dev/null; fi
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT

start() {
  id=$(docker run -d --pull never -p 127.0.0.1::4000 -e LP_ADMIN_HASH -v "$volume:/app/data" "local-party-next:$tag")
  port=$(docker port "$id" 4000/tcp | cut -d: -f2)
  base="http://127.0.0.1:$port"
  for _ in $(seq 1 30); do
    if [[ $(docker inspect -f '{{.State.Health.Status}}' "$id") == healthy ]]; then
      return
    fi
    sleep 1
  done
  docker logs "$id" >&2
  exit 1
}

start
# Published traffic must not be able to read or change maintenance state.
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$base/health") == 403 ]]
[[ $(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'X-Forwarded-For: 127.0.0.1' "$base/maintenance/drain") == 403 ]]
docker exec -i "$id" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'

assert.deepEqual(readdirSync('/app').sort(), ['app.cjs', 'data', 'public'])
assert.notEqual(process.getuid(), 0)
const base = 'http://127.0.0.1:4000'
for (const action of ['drain', 'resume']) {
  const response = await fetch(base + '/maintenance/' + action, { method: 'POST' })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).activeRooms, 0)
  const health = await (await fetch(base + '/health')).json()
  assert.equal(health.ready, true)
  assert.equal(health.storageWorkerAlive, true)
  assert.equal(health.storageWritable, true)
  assert.equal(health.pendingWrites, 0)
  assert.equal(health.canCreateRoom, action === 'resume')
  assert.equal(health.draining, action === 'drain')
}
JS

SMOKE_ADMIN_PASSWORD="$password" SMOKE_BASE_URL="$base/local-party/" node e2e/smoke/production.mjs

# Recreate the container, verify the screening created by the browser survived.
docker stop "$id" >/dev/null
docker rm "$id" >/dev/null
id=

# Keep this exercise confined to a small, throwaway filesystem with a hard limit.
docker run --rm -i --pull never --read-only --network none \
  --tmpfs /app/data:rw,uid=1000,gid=1000,mode=0700,size=2m \
  "local-party-next:$tag" node --input-type=module - <<'JS' &
import assert from 'node:assert/strict'
import { statfsSync, unlinkSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { mock } from 'node:test'
import bundle from './app.cjs'

const dir = '/app/data'
const journal = new bundle.Journal(dir + '/test.sqlite')
await journal.start()
try {
  const now = Date.now()
  const session = {
    sessionId: 'a'.repeat(20), roomLogRef: null, started: now, lastActive: now,
    peak: 1, gap: 0, ended: null, reason: null, together: null,
  }
  const event = (kind, i) => ({ kind, at: now + i, member: 'A', outcome: null })
  await journal.create({ session, event: event('created', 0) })
  const warnings = mock.method(console, 'warn')
  const fs = statfsSync(dir)
  assert.equal(fs.type, 0x01021994) // TMPFS_MAGIC
  assert.ok(fs.bsize * fs.blocks <= 2 * 1024 * 1024)
  writeFileSync(dir + '/reserve', Buffer.alloc(fs.bsize * fs.bavail))
  const events = Array.from({ length: 120 }, (_, i) => ({
    session: { ...session }, event: event('matched', i + 1),
  }))
  assert.equal(await journal.save(events), false)
  assert.equal(journal.writable, false)
  assert.equal(JSON.parse(warnings.mock.calls[0].arguments[0]).code, 'full')
  await journal.save([{
    session: { ...session, ended: now + 121, reason: 'empty' }, event: event('empty', 121),
  }])
  assert.equal(journal.health.pendingWrites, 2)
  unlinkSync(dir + '/reserve')
  for (let n = 0; n < 100 && !journal.writable; n++) await delay(100)
  assert.equal(journal.writable, true)
  assert.equal(journal.health.pendingWrites, 0)
  const page = await journal.history({
    sessionId: session.sessionId, from: 0, to: Number.MAX_SAFE_INTEGER, offset: 0,
  })
  assert.deepEqual(page.events.map(e => e.at), Array.from({ length: 122 }, (_, i) => now + i))
  assert.equal(page.selected.reason, 'empty')
  assert.equal(page.selected.gap, 1)
  console.log('SQLite recovered all pending events after disk full')
} finally {
  await journal.close()
}
JS
recovery=$!

# Only the recreated server needs the persistent volume. Start it while
# the isolated disk test runs, and propagate either failure.
start
wait "$recovery"
SMOKE_ADMIN_PASSWORD="$password" node --input-type=module - "$base" <<'JS'
import assert from 'node:assert/strict'
const base = process.argv[2]
const login = await fetch(base + '/api/admin/login', {
  method: 'POST',
  headers: { Origin: base, 'Content-Type': 'application/json', 'X-Local-Party': 'admin' },
  body: JSON.stringify({password: process.env.SMOKE_ADMIN_PASSWORD}),
})
assert.equal(login.status, 200)
const headers = { Cookie: login.headers.get('set-cookie').split(';')[0] }
const response = await fetch(base + '/api/admin/history', {headers})
assert.equal(response.status, 200)
assert.ok((await response.json()).rows.some(row => row.peak === 2 && row.reason === 'interrupted'))
for (const path of ['/local-party/data/local-party.sqlite', '/data/local-party.sqlite', '/local-party/.env'])
  assert.equal((await fetch(base + path)).status, 404)
console.log('SQLite history survived container recreation')
JS
