#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Serialize manual deployments, CI and rollbacks.
state=$(git rev-parse --absolute-git-dir)
pending="$state/local-party.pending"
mode=${1:-deploy}
if [[ "$mode" == watch ]]; then
    # One waiter per queued build. A superseded waiter exits without applying
    # its environment to a newer release. Never inherit the deployment lock.
    while [[ -s "$pending" && $(cat "$pending") == "$2" ]]; do
        # Keep slow health checks from accumulating a minute of drift.
        read -r _ _ _ due <<< "$2"
        delay=60
        if [[ "${due:-}" =~ ^[1-9][0-9]*$ ]]; then
            remaining=$((due - $(date +%s)))
            if ((remaining <= 0)); then delay=5
            elif ((remaining < delay)); then delay=$remaining
            fi
        fi
        sleep "$delay"
        # A transient health/fetch failure should not strand an idle release.
        # switch_version clears the ticket BEFORE attempting container changes.
        if ! ./deploy.sh pending "$2"; then
            [[ -s "$pending" && $(cat "$pending") == "$2" ]] || exit 1
            echo "待发检查失败，稍后重查" >&2
        fi
    done
    exit 0
fi
exec 9>"$state/local-party-deploy.lock"
if [[ "$mode" == pending ]]; then
    flock -n 9 || exit 0
else
    # A watcher can be checking an obsolete ticket when a newer push arrives.
    # Wait for that check, then pull and validate the requested commit under lock.
    flock 9
fi
force=${ALLOW_ACTIVE_ROOMS:-0}
[[ "$force" =~ ^[01]$ ]] || { echo "ALLOW_ACTIVE_ROOMS 仅支持 0 或 1" >&2; exit 2; }

usage() {
    echo "用法：./deploy.sh [deploy | pending | build | rollback TAG | clean | help]"
    echo "默认使用刚拉取的 origin/master。设置 DEPLOY_COMMIT=<40 位提交哈希> 可限定部署版本。"
    echo "镜像用 Git 短哈希标记。清理时最多保留 3 个发布版本，优先保留容器使用的版本。"
    echo "默认空闲即发布，有人时最多等待 20 分钟。ALLOW_ACTIVE_ROOMS=1 跳过等待并先保存进度。"
}

require_clean_tree() {
    local changes
    changes=$(git status --porcelain)
    [[ -z "$changes" ]] || { echo "工作区非干净，拒绝部署" >&2; exit 1; }
}

build() {
    local fetched commit
    [[ "$(git branch --show-current)" == master ]] || { echo "生产工作区必须位于 master" >&2; exit 1; }
    require_clean_tree
    if [[ -n "${DEPLOY_COMMIT+x}" && ! "${DEPLOY_COMMIT:-}" =~ ^[0-9a-f]{40}$ ]]; then
        echo "DEPLOY_COMMIT 必须是完整的 40 位提交哈希" >&2
        exit 1
    fi
    git pull --ff-only origin master
    # A fast-forward-only pull also succeeds when the local branch is ahead.
    fetched=$(git rev-parse --verify FETCH_HEAD)
    commit=$(git rev-parse --verify HEAD)
    [[ "$commit" == "$fetched" ]] || { echo "本地提交与 origin/master 不一致，拒绝部署" >&2; exit 1; }
    if [[ -n "${DEPLOY_COMMIT:-}" && "$commit" != "$DEPLOY_COMMIT" ]]; then
        echo "master 已更新，跳过本次部署，由新提交的部署任务处理。"
        exit 0
    fi
    require_clean_tree
    # Leave the old plan in place while building. A replacement inherits
    # its deadline from the running server, not the time of the new push.
    if [[ "$mode" == deploy && -s "$pending" ]]; then trap cancel_pending EXIT; fi
    TAG=$(git rev-parse --short=7 "$commit")
    export TAG GIT_COMMIT_HASH="$commit" GIT_HAS_CHANGES=false
    docker compose build
    echo "镜像已构建，版本 $TAG"
}

maintenance() {
    docker compose exec -T local-party node -e '
        const action = process.argv[3]
        const deadline = Number(process.argv[2]) * 1000
        const onlyIfIdle = action === "drain" && process.argv[1] === "0"
        const health = action === "health" || action === "ready"
        const path = health ? "health" : "maintenance/" + action
        fetch("http://127.0.0.1:4000/" + path, {
            method: health ? "GET" : "POST",
            signal: AbortSignal.timeout(5000),
            ...((deadline || onlyIfIdle) && {
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify(onlyIfIdle ? { onlyIfIdle } : { deadline }),
            }),
        }).then(async r => {
            // The first rollout can still be talking to the pre-schedule image.
            if (action === "schedule" && r.status === 404) return console.log(0)
            if (!r.ok) throw Error("Maintenance HTTP " + r.status)
            const body = await r.json()
            if (!Number.isSafeInteger(body.activeRooms) || body.activeRooms < 0 ||
                (action === "ready" && !body.canCreateRoom)) throw Error("Invalid service state")
            if (action === "schedule") {
                if (!Number.isSafeInteger(body.deadline) || body.deadline <= 0 || body.deadline > deadline)
                    throw Error("Invalid maintenance deadline")
                return console.log(body.deadline / 1000)
            }
            if (onlyIfIdle && body.skipped) return console.log("busy")
            console.log(body.activeRooms)
        })
    ' "$force" "${2:-0}" "$1"
}

cancel_pending() {
    : > "$pending"
    maintenance resume >/dev/null || echo "恢复接入失败" >&2
}

deadline=0
defer_release() {
    if [[ "$mode" == rollback ]]; then
        echo "仍有活动房间，回滚已取消。" >&2
        exit 1
    fi
    if [[ "$mode" == deploy ]]; then
        trap cancel_pending EXIT
        deadline=$(maintenance schedule "$(( $(date +%s) + 1200 ))")
        [[ "$deadline" =~ ^[0-9]+$ ]] || exit 1
        local ticket="$GIT_COMMIT_HASH $TAG $$-$RANDOM $deadline"
        printf '%s\n' "$ticket" > "$pending.tmp"
        mv "$pending.tmp" "$pending"
        nohup ./deploy.sh watch "$ticket" 9>&- </dev/null >>"$state/local-party-deploy.log" 2>&1 &
        trap - EXIT
        echo "已构建 $TAG，等待空闲后自动发布。日志 $state/local-party-deploy.log"
        if ((deadline)); then
            echo "计划截止时间（Unix 秒）$deadline，到时仍有活动房间将先保存快照。"
        else
            echo "旧服务不支持维护公告，仅在空闲时切换。"
        fi
    fi
    exit 0
}

prepare_switch() {
    local active
    if [[ "$force" == 0 ]]; then
        active=$(maintenance health)
        [[ "$active" == 0 ]] || defer_release
    fi
    trap cancel_pending EXIT
    if [[ "$mode" == pending && "$force" == 1 ]]; then
        active=$(maintenance drain "$deadline")
    else
        active=$(maintenance drain)
    fi
    if [[ "$active" != 0 ]]; then
        if [[ "$force" == 0 ]]; then
            # A new room won the race. Current servers skip the drain atomically.
            # Only a legacy server needs to be reopened here.
            trap - EXIT
            if [[ "$active" != busy ]]; then maintenance resume >/dev/null; fi
            defer_release
        fi
        echo "强制更新，保存 $active 个活动房间"
        maintenance checkpoint >/dev/null || { echo "快照失败，已取消切换" >&2; exit 1; }
    fi
}

start() {
    docker compose up -d --no-build --pull never --wait --wait-timeout 90 &&
        maintenance resume >/dev/null && maintenance ready >/dev/null
}

switch_version() {
    local previous= running image
    docker image inspect "local-party-next:$TAG" >/dev/null
    running=$(docker ps --format '{{.Names}}')
    if grep -qx local-party <<< "$running"; then
        image=$(docker inspect -f '{{.Config.Image}}' local-party)
        previous=${image#local-party-next:}
        prepare_switch
    fi
    : > "$pending"
    if start; then
        trap - EXIT
        echo "页面和房间服务健康检查通过，当前版本 $TAG"
    else
        echo "发布失败" >&2
        if [[ -n "$previous" ]]; then
            echo "正在恢复 $previous" >&2
            TAG="$previous" start || { echo "回滚失败，需要人工检查服务" >&2; exit 1; }
        fi
        trap - EXIT
        exit 1
    fi
}

clean() {
    local label='label=org.opencontainers.image.title=local-party-next'
    local images in_use row ref count=0 unused=() i
    # Oldest first, including releases tagged with a full commit hash.
    images=$(TZ=UTC docker image ls --filter "$label" \
        --format '{{.CreatedAt}} {{.Repository}}:{{.Tag}}' local-party-next | LC_ALL=C sort)
    in_use=$(docker ps -a --format '{{.Image}}')
    if [[ -s "$pending" ]]; then
        local queued
        read -r _ queued _ < "$pending"
        in_use+=$'\n'"local-party-next:$queued"
    fi
    while IFS= read -r row; do
        ref=${row##* }
        [[ "$ref" =~ ^local-party-next:[0-9a-f]{7,40}$ ]] || continue
        count=$((count + 1))
        grep -Fxq "$ref" <<< "$in_use" || unused+=("$ref")
    done <<< "$images"

    for ((i = 0; count > 3 && i < ${#unused[@]}; i++)); do
        docker image rm "${unused[i]}" >/dev/null
        count=$((count - 1))
    done
    docker image prune -f --filter "$label" >/dev/null
    echo "已删除 $i 个旧版本，保留 $count 个发布版本"
}

case "${1:-deploy}" in
    deploy) build; switch_version; clean ;;
    pending)
        [[ -s "$pending" ]] || exit 0
        [[ -z "${2:-}" || $(cat "$pending") == "$2" ]] || exit 0
        read -r target TAG _ deadline < "$pending"
        deadline=${deadline:-0}
        [[ "$deadline" =~ ^[0-9]+$ ]] || exit 1
        [[ "$target" =~ ^[0-9a-f]{40}$ && "$TAG" =~ ^[0-9a-f]{7,40}$ && "$target" == "$TAG"* ]] || exit 1
        export TAG
        force=0
        [[ "$(git branch --show-current)" == master ]] || exit 1
        require_clean_tree
        active=$(maintenance health)
        if ((deadline && $(date +%s) >= deadline)); then
            force=1
        elif [[ "$active" != 0 ]]; then
            exit 0
        fi
        git fetch --quiet origin master
        if [[ "$target" != "$(git rev-parse HEAD)" || "$target" != "$(git rev-parse FETCH_HEAD)" ]]; then
            echo "待发版本 $TAG 已过时，跳过"
            cancel_pending
            exit 0
        fi
        switch_version
        clean ;;
    build) build ;;
    rollback)
        [[ $# -eq 2 ]] || { usage >&2; exit 2; }
        export TAG="$2"
        switch_version
        ;;
    clean) clean ;;
    help|-h|--help) usage ;;
    *) usage >&2; exit 2 ;;
esac
