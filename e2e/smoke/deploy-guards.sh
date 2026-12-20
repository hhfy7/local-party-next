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
has_flock=1
if ! command -v flock >/dev/null; then
    has_flock=0
    # macOS lacks flock. This is a single invocation test, not a lock test.
    printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/flock"
    chmod +x "$work/bin/flock"
fi
cat > "$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
    'compose build')
        [[ "$TAG" == "$(git rev-parse --short=7 HEAD)" && "$GIT_COMMIT_HASH" == "$(git rev-parse HEAD)" && "$GIT_HAS_CHANGES" == false ]]
        echo build >> "$ACTIONS" ;;
    'compose up')
        echo "up $TAG" >> "$ACTIONS"
        [[ "$TAG" != "${FAIL_TAG:-}" ]] ;;
    'image ls')
        [[ "${!#}" == local-party-next && "$*" == *'label=org.opencontainers.image.title=local-party-next'* ]]
        echo "${TEST_IMAGES:-}" ;;
    'image rm') [[ $# == 3 ]]; echo "rm $3" >> "$ACTIONS" ;;
    'image prune')
        [[ "${!#}" == label=org.opencontainers.image.title=local-party-next ]]
        echo prune >> "$ACTIONS" ;;
    'image inspect') echo image >> "$ACTIONS" ;;
    'ps --format') echo ps >> "$ACTIONS"; echo local-party ;;
    'ps -a') echo "${TEST_IN_USE:-}" ;;
    'inspect -f') echo inspect >> "$ACTIONS"; echo local-party-next:previous ;;
    'compose exec')
        echo "${!#}" >> "$ACTIONS"
        [[ "${!#}" != "${FAIL_STEP:-}" ]] || exit 1
        case "${!#}" in
          health)
            if [[ -n "${CHECK_STARTED:-}" ]]; then
                touch "$CHECK_STARTED"
                "$REAL_SLEEP" 1
            fi
            if [[ -n "${FAIL_ONCE:-}" && ! -e "$FAIL_ONCE" ]]; then
                touch "$FAIL_ONCE"; exit 1
            fi
            echo "$TEST_ROOMS" ;;
          drain) echo "${DRAIN_ROOMS:-$TEST_ROOMS}" ;;
          *) echo 0 ;;
        esac ;;
    *) echo "unexpected Docker command: $1 $2" >> "$ACTIONS"; exit 2 ;;
esac
STUB
export REAL_SLEEP="$(command -v sleep)"
# Advance the queued job explicitly so tests do not leave background processes.
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/nohup"
chmod +x "$work/bin/docker" "$work/bin/nohup"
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
pre=$'build\nimage\nps\ninspect'
check_guard protect-active-room 0 "$pre"$'\nhealth' "$commit" 等待空闲
queued=.git/local-party.pending
[[ $(cat "$queued") == "$commit "* ]]
: > "$ACTIONS"
# Exercise the real wait loop with one transient failure and a bounded fake clock.
printf '#!/usr/bin/env bash\n[[ "$1" == 60 && $(wc -l < "$ACTIONS") -lt 3 ]]\n' > "$work/bin/sleep"
chmod +x "$work/bin/sleep"
TEST_ROOMS=0 FAIL_ONCE="$work/health-error" ./deploy.sh watch "$(cat "$queued")"
[[ ! -s "$queued" && $(cat "$ACTIONS") == $'health\nhealth\nimage\nps\ninspect\nhealth\ndrain\nup '"${commit:0:7}"$'\nresume\nready\nprune' ]]
echo 'R1 pending release passed'
TEST_ROOMS=0 DRAIN_ROOMS=1 check_guard raced-room 0 "$pre"$'\nhealth\ndrain\nresume' "$commit" 等待空闲
[[ -s "$queued" ]]
git -C "$work/origin" commit -qm 'New upstream release' --allow-empty
: > "$ACTIONS"
latest=$(git -C "$work/origin" rev-parse HEAD)
if [[ "$has_flock" == 1 ]]; then
    # The old watcher owns the lock while the newer push reaches the server.
    TEST_ROOMS=0 CHECK_STARTED="$work/check-started" ./deploy.sh pending &
    watcher=$!
    for _ in {1..200}; do
        [[ ! -e "$work/check-started" ]] || break
        "$REAL_SLEEP" 0.02
    done
    [[ -e "$work/check-started" ]]
    status=0
    DEPLOY_COMMIT="$latest" ./deploy.sh || status=$?
    wait "$watcher"
    [[ $status == 0 && $(cat "$queued") == "$latest "* ]]
    [[ $(cat "$ACTIONS") == health$'\n'"$pre"$'\nhealth' ]]
    echo 'R1 newer push survives pending check passed'
else
    TEST_ROOMS=0 ./deploy.sh pending
    [[ ! -s "$queued" && $(cat "$ACTIONS") == health ]]
fi
echo 'R1 stale release passed'
tag=$(git -C "$work/origin" rev-parse --short=7 HEAD)
deploy="$pre"$'\ndrain\ncheckpoint\nup '"$tag"
expected="$deploy"$'\nresume\nready\nprune'
check_guard manual-active-fast-forward 0 "$pre"$'\nhealth' manual 等待空闲
[[ $(cat "$queued") == "$latest "* ]]
ALLOW_ACTIVE_ROOMS=1 check_guard pinned-active-release 0 "$expected" "$latest" "当前版本 $tag"
[[ ! -s "$queued" ]]
ALLOW_ACTIVE_ROOMS=1 FAIL_STEP=checkpoint check_guard failed-checkpoint 1 "$pre"$'\ndrain\ncheckpoint\nresume' "$latest" 快照失败
TEST_ROOMS=0 check_guard protected-idle 0 "$pre"$'\nhealth\ndrain\nup '"$tag"$'\nresume\nready\nprune' "$latest" "当前版本 $tag"

# Docker output may be unsorted. Keep the running version plus the two newest.
export TEST_IN_USE="local-party-next:$tag"
export TEST_IMAGES="2026-12-11 10:00:00 +0000 UTC local-party-next:1111111
2026-12-13 12:00:00 +0000 UTC local-party-next:2222222
2026-12-09 10:00:00 +0000 UTC local-party-next:$tag
2026-12-10 10:00:00 +0000 UTC local-party-next:$commit
2026-12-12 10:00:00 +0000 UTC local-party-next:3333333
2026-12-08 10:00:00 +0000 UTC local-party-next:local
2026-12-08 10:00:00 +0000 UTC another-app:abcdef0"
removed=$'rm local-party-next:'"$commit"$'\nrm local-party-next:1111111\nprune'
ALLOW_ACTIVE_ROOMS=1 check_guard retain-three 0 "$deploy"$'\nresume\nready\n'"$removed" manual "已删除 2 个旧版本，保留 3 个发布版本"
ALLOW_ACTIVE_ROOMS=1 FAIL_TAG="$tag" check_guard failed-release 1 "$deploy"$'\nup previous\nresume\nready' manual "正在恢复 previous"
git commit -qm 'Local only' --allow-empty
check_guard local-ahead 1 '' manual '本地提交与 origin/master 不一致'
