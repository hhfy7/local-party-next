#!/usr/bin/env bash
# From this directory with the repository's installed dependencies.
set -eu
root=$(git rev-parse --show-toplevel)
out=$(realpath -m "${1:?choose an output directory}")
mkdir -p "$out"
work=$(mktemp -d "$out/work.XXXXXX")
git -C "$root" archive 5e90181 tsconfig.json packages/client | tar -x -C "$work"
app="$work/packages/client"
ln -s "$root/packages/client/node_modules" "$app/node_modules"
variant=${2:-star-gull}
cp wings.js "$app/src/"
case "$variant" in
  star-gull) cp study.jsx study.css "$app/src/" ;;
  coast)
    cp coast.jsx "$app/src/study.jsx"
    cp coast.css "$app/src/"
    # Swap the admin link for a local study navigation link in this copy.
    sed -i '/title="需站点管理口令"/,/<\/a>/c\              href="#room">候场试映</a>' "$app/src/features/room/EntryLayout.tsx"
    ;;
  *) exit 1 ;;
esac
cd "$app"
# Give the review timeline access to the real switch, in this copy only.
sed -i '/motion.current = createEclipse/a\      window.sky = motion.current' src/components/ui/ThemeSwitch.tsx
sed -i 's/localStorage.setItem(KEY, preference)/\/\/ Offline study/' src/components/ui/theme.ts
echo '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>晴海入夜 · 星鸥 | Local Party</title></head><body><div id="root"></div><script type="module" src="/src/study.jsx"></script></body></html>' > index.html
GIT_COMMIT_HASH=5e90181 node --input-type=module - "$out" "$variant" <<'JS'
import { build } from 'vite'
import { writeFileSync } from 'node:fs'
const {output} = await build({build:{
  assetsInlineLimit: 500000, write:false,
  rolldownOptions:{output:{codeSplitting:false}}
}})
const asset = ext => output.find(v => v.fileName.endsWith(ext)).source
const code = output.find(v => v.isEntry).code
const html = asset('.html')
  .replace(/<script .*?<\/script>/,'')
  .replace(/<link .*?>/,()=>'<style>'+asset('.css')+'</style>')
  .replace('</body>',()=>'<script type="module">'+code.replaceAll('</script','<\\/script')+'</script></body>')
const name = process.argv[3]
writeFileSync(process.argv[2]+'/'+name+'.html',name === 'coast' ? html.replace('晴海入夜 · 星鸥','晴海入夜 · 归远试映') : html)
JS
