#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
tag="${1:-local}"
id=$(docker run -d --pull never -p 127.0.0.1::4000 "local-party-next:$tag")
trap 'docker rm -f "$id" >/dev/null' EXIT
port=$(docker port "$id" 4000/tcp | cut -d: -f2)
base="http://127.0.0.1:$port"

for _ in $(seq 1 30); do
  if [[ $(docker inspect -f '{{.State.Health.Status}}' "$id") == healthy ]]; then
    break
  fi
  sleep 1
done
if [[ $(docker inspect -f '{{.State.Health.Status}}' "$id") != healthy ]]; then
  docker logs "$id" >&2
  exit 1
fi

# Published traffic must not be able to read or change maintenance state.
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$base/health") == 403 ]]
[[ $(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'X-Forwarded-For: 127.0.0.1' "$base/maintenance/drain") == 403 ]]
docker exec -i "$id" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'

assert.deepEqual(readdirSync('/app').sort(), ['app.cjs', 'public'])
assert.notEqual(process.getuid(), 0)
const base = 'http://127.0.0.1:4000'
for (const action of ['drain', 'resume']) {
  const response = await fetch(base + '/maintenance/' + action, { method: 'POST' })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).activeRooms, 0)
  const health = await (await fetch(base + '/health')).json()
  assert.equal(health.ready, true)
  assert.equal(health.draining, action === 'drain')
}
JS

SMOKE_BASE_URL="$base/local-party/" pnpm smoke:production
