#!/usr/bin/env bash
# R1. Exercise the checked-in deployment script entirely against local Git clones.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/local-party-deploy.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file
export XDG_RUNTIME_DIR="$work" ACTIONS="$work/actions" ALLOW_ACTIVE_ROOMS=0
export DOCKER_HOST="unix://$work/no-daemon"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
git clone --quiet --local --shared "$root" "$work/origin"
git -C "$work/origin" branch -M master
git -C "$work/origin" remote remove origin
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
    'compose build') echo build >> "$ACTIONS" ;;
    'image inspect') echo image >> "$ACTIONS" ;;
    'ps --format') echo ps >> "$ACTIONS"; echo local-party ;;
    'inspect -f') echo inspect >> "$ACTIONS"; echo local-party-next:previous ;;
    'compose exec')
        echo "${!#}" >> "$ACTIONS"
        if [[ "${!#}" == drain ]]; then echo 1; else echo 0; fi ;;
    *) echo "unexpected Docker command: $1 $2" >> "$ACTIONS"; exit 2 ;;
esac
STUB
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH"

check_guard() {
    local scenario=$1 expected=$2 expected_actions=$3 revision=$4 reason=$5 status=0
    : > "$ACTIONS"
    DEPLOY_COMMIT="$revision" bash ./deploy.sh > "$work/output" 2>&1 || status=$?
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
check_guard active-room 1 $'build\nimage\nps\ninspect\ndrain\nresume' "$commit" 取消发布并恢复接入
