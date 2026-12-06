#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
name="lp-smoke-$$"
tag="${1:-quality-check}"
cleanup() {
  docker rm -f "$name-front" "$name-back" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create "$name" >/dev/null
docker run -d --name "$name-back" --network "$name" --network-alias local-party-backend "local-party-backend:$tag" >/dev/null
docker run -d --name "$name-front" --network "$name" -p 127.0.0.1::80 "local-party-frontend:$tag" >/dev/null
port=$(docker port "$name-front" 80/tcp | sed 's/.*://')
base="http://127.0.0.1:$port/local-party/"
for _ in $(seq 1 30); do
  if curl -fsS "$base" >/dev/null && docker exec "$name-back" node -e "fetch('http://127.0.0.1:4000/health').then(async r=>process.exit(r.ok&&(await r.json()).ready?0:1)).catch(()=>process.exit(1))"; then
    docker exec "$name-back" node -e "for(const name of ['vitest','typescript','tsx']) { try { require.resolve(name); process.exit(1) } catch(e) { if(e.code!=='MODULE_NOT_FOUND') throw e } } if(require('node:fs').readdirSync('dist',{recursive:true}).some(f=>/(__tests__|\.test\.js)/.test(f))) process.exit(1)"
    docker exec "$name-back" node -e "const assert=require('node:assert/strict'); (async()=>{const base='http://127.0.0.1:4000'; let r=await fetch(base+'/maintenance/drain',{method:'POST'});assert.equal(r.status,200);assert.equal((await r.json()).activeRooms,0);assert.equal((await(await fetch(base+'/health')).json()).draining,true);r=await fetch(base+'/maintenance/resume',{method:'POST'});assert.equal(r.status,200);assert.equal((await(await fetch(base+'/health')).json()).draining,false)})().catch(e=>{console.error(e);process.exitCode=1})"
    SMOKE_BASE_URL="$base" pnpm smoke:production
    exit 0
  fi
  sleep 1
done
docker logs "$name-back" >&2
docker logs "$name-front" >&2
exit 1
