#!/usr/bin/env bash
# R1. Exercise the checked-in deployment script entirely against local Git clones.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/local-party-deploy.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file
export XDG_RUNTIME_DIR="$work" ACTIONS="$work/actions" TEST_ROOMS=1
unset ALLOW_ACTIVE_ROOMS
export DOCKER_HOST="unix://$work/no-daemon"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
git clone --quiet --local --shared "$root" "$work/origin"
git -C "$work/origin" checkout -q -B master
git -C "$work/origin" remote remove origin
export GIT_AUTHOR_NAME=Test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
# Test edits before commit without dirtying the simulated production checkout.
cp "$root/deploy.sh" "$work/origin/deploy.sh"
if ! git -C "$work/origin" diff --quiet -- deploy.sh; then
    git -C "$work/origin" commit -qm 'Test current deploy script' -- deploy.sh
fi
git clone --quiet --local --shared "$work/origin" "$work/checkout"
cd "$work/checkout"
commit=$(git rev-parse HEAD)
cmp "$root/deploy.sh" deploy.sh
mkdir "$work/bin"
if ! command -v flock >/dev/null; then
    # macOS lacks flock. This is a single invocation test, not a lock test.
    printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/flock"
    chmod +x "$work/bin/flock"
fi
cat > "$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
    'compose build')
        [[ "$TAG" == "$(git rev-parse HEAD)" && "$GIT_COMMIT_HASH" == "$TAG" && "$GIT_HAS_CHANGES" == false ]]
        echo build >> "$ACTIONS" ;;
    'compose up') echo "up $TAG" >> "$ACTIONS" ;;
    'image prune') echo clean >> "$ACTIONS" ;;
    'image inspect') echo image >> "$ACTIONS" ;;
    'ps --format') echo ps >> "$ACTIONS"; echo local-party ;;
    'inspect -f') echo inspect >> "$ACTIONS"; echo local-party-next:previous ;;
    'compose exec')
        echo "${!#}" >> "$ACTIONS"
        if [[ "${!#}" == drain ]]; then echo "$TEST_ROOMS"; else echo 0; fi ;;
    *) echo "unexpected Docker command: $1 $2" >> "$ACTIONS"; exit 2 ;;
esac
STUB
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH"

check_guard() {
    local scenario=$1 expected=$2 expected_actions=$3 revision=$4 reason=$5 status=0
    : > "$ACTIONS"
    if [[ "$revision" == manual ]]; then
        (unset DEPLOY_COMMIT; ./deploy.sh) > "$work/output" 2>&1 || status=$?
    else
        DEPLOY_COMMIT="$revision" ./deploy.sh > "$work/output" 2>&1 || status=$?
    fi
    if [[ "$status" != "$expected" || "$(cat "$ACTIONS")" != "$expected_actions" ]] || ! grep -Fq "$reason" "$work/output"; then
        echo "R1 $scenario failed (exit $status)" >&2
        cat "$work/output" "$ACTIONS" >&2
        exit 1
    fi
    echo "R1 $scenario passed"
}

git remote set-url origin "$work/missing-origin"
check_guard pull-error 1 '' "$commit" missing-origin
git remote set-url origin "$work/origin"
echo dirty > local-change.txt
check_guard dirty-tree 1 '' "$commit" 工作区非干净
rm local-change.txt
check_guard wrong-commit 0 '' 0000000000000000000000000000000000000000 跳过本次部署
check_guard empty-commit 1 '' '' 'DEPLOY_COMMIT 必须'
check_guard short-commit 1 '' "${commit:0:7}" 'DEPLOY_COMMIT 必须'
ALLOW_ACTIVE_ROOMS=0 check_guard protect-active-room 1 $'build\nimage\nps\ninspect\ndrain\nresume' "$commit" 取消发布并恢复接入

git -C "$work/origin" commit -qm 'New upstream release' --allow-empty
latest=$(git -C "$work/origin" rev-parse HEAD)
expected=$'build\nimage\nps\ninspect\nup '"$latest"$'\nresume\nclean'
check_guard manual-active-fast-forward 0 "$expected" manual "当前版本 $latest"
check_guard pinned-active-release 0 "$expected" "$latest" "当前版本 $latest"
TEST_ROOMS=0 ALLOW_ACTIVE_ROOMS=0 check_guard protected-idle 0 $'build\nimage\nps\ninspect\ndrain\nup '"$latest"$'\nresume\nclean' "$latest" "当前版本 $latest"
git commit -qm 'Local only' --allow-empty
check_guard local-ahead 1 '' manual '本地提交与 origin/master 不一致'
