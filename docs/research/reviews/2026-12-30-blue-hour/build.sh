#!/usr/bin/env bash
# Run from this directory with dependencies already installed at the repo root.
set -eu
study=$PWD
root=$(git rev-parse --show-toplevel)
out=$(realpath -m "${1:?choose a new output directory}")
mkdir -p "$out"
work=$(mktemp -d "$out/work.XXXXXX")
git -C "$root" archive f2660d6 tsconfig.json packages/client | tar -x -C "$work"
app="$work/packages/client"
ln -s "$root/packages/client/node_modules" "$app/node_modules"
cp study.jsx study.css light.js "$app/src/"
cd "$app"
# Only expose the existing switch in the scratch build. Never write a preference.
sed -i 's/^function Seascape()/export function Seascape()/;s/{glints}/<div className="wave-light">{glints}<\/div>/' src/features/room/ScreeningArt.tsx
sed -i '/motion.current = createEclipse/a\      window.sky = motion.current' src/components/ui/ThemeSwitch.tsx
sed -i '/onClick={event => {/a\        if(window.frozen && (!suppressClick.current || event.detail === 0)){ window.frozen=false; const target=motion.current.position < .5; if(target===dark) motion.current.settle(dark); else onToggle(); return }' src/components/ui/ThemeSwitch.tsx
sed -i 's/localStorage.setItem(KEY, preference)/\/\/ Preview only./' src/components/ui/theme.ts
echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>晴海入夜 · Local Party 动效研究</title></head><body><div id="root"></div><script type="module" src="/src/study.jsx"></script></body></html>' > index.html
GIT_COMMIT_HASH=f2660d6 node_modules/.bin/vite build --assetsInlineLimit 500000
node --input-type=module - "$out" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs'
const get=p=>readFileSync('dist/'+p,'utf8')
const html=get('index.html')
const js=get(html.match(/src="\/local-party\/(.*?)"/)[1])
const css=get(html.match(/href="\/local-party\/(.*?)"/)[1])
writeFileSync(process.argv[2]+'/blue-hour.html',html.replace(/<script .*?<\/script>/,'').replace(/<link .*?>/,()=>'<style>'+css+'</style>').replace('</body>',()=>'<script type="module">'+js.replaceAll('</script','<\\/script')+'</script></body>'))
JS
node "$study/bake.mjs" "$out"
