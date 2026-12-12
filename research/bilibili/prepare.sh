#!/usr/bin/env bash
# Run from the work checkout. Only populate the lab's own fixture directory.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
asset="$PWD/e2e/test-assets/small-video.mp4"
test -f "$asset" || { echo 'Run from the work repo root' >&2; exit 1; }
mkdir -p "$dir/fixture"
cd "$dir/fixture"
curl -fsSL --max-time 25 'https://niknight.cn/' -o site
for script in 'browser@4.js' 'hls.js?v=2024117' 'index.js?v=20241257' 'bili-danmaku.js?v=20260612' 'player.js?v=20241203' 'sync.js?v=2024110' 'player_checked.js?v=20241203' 'config.js?v=20260705'; do
  curl -fsSL --max-time 25 "https://niknight.cn/static/js/$script" -o "${script%%\?*}"
done
sha256sum --check ../scripts.sha256
ffmpeg -nostdin -loglevel error -stream_loop 15 -i "$asset" -map 0:v:0 -map '0:a?' -c copy -movflags +faststart -y long.mp4
