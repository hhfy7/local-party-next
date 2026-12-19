#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Serialize manual deployments, CI and rollbacks.
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/local-party-next-deploy.lock"
flock -n 9 || { echo "已有部署正在执行" >&2; exit 1; }

usage() {
    echo "用法：./deploy.sh [deploy | build | rollback TAG | clean | help]"
    echo "默认使用刚拉取的 origin/master。设置 DEPLOY_COMMIT=<40 位提交哈希> 可限定部署版本。"
    echo "镜像用 Git 短哈希标记。清理时最多保留 3 个发布版本，优先保留容器使用的版本。"
    echo "默认允许替换有活动房间的容器。设置 ALLOW_ACTIVE_ROOMS=0 可要求空闲时才切换。"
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
    TAG=$(git rev-parse --short=7 "$commit")
    export TAG GIT_COMMIT_HASH="$commit" GIT_HAS_CHANGES=false
    docker compose build
    echo "镜像已构建，版本 $TAG"
}

maintenance() {
    docker compose exec -T local-party node -e '
        const url = "http://127.0.0.1:4000/maintenance/" + process.argv[1]
        fetch(url, {method: "POST", signal: AbortSignal.timeout(5000)}).then(async r => {
            if (!r.ok) throw Error("Maintenance HTTP " + r.status)
            console.log((await r.json()).activeRooms)
        })
    ' "$1"
}

ensure_idle() {
    local active
    if [[ "${ALLOW_ACTIVE_ROOMS:-1}" == 1 ]]; then
        echo "允许有活动房间时发布，替换容器会结束当前会话"
        return
    fi
    if ! active=$(maintenance drain) || [[ "$active" != 0 ]]; then
        echo "存在观影会话或无法确认空闲，取消发布并恢复接入。" >&2
        maintenance resume >/dev/null
        exit 1
    fi
}

start() {
    docker compose up -d --no-build --pull never --wait --wait-timeout 90 &&
        maintenance resume >/dev/null
}

switch_version() {
    local previous= running image
    docker image inspect "local-party-next:$TAG" >/dev/null
    running=$(docker ps --format '{{.Names}}')
    if grep -Eq '^lp-(frontend|backend)$' <<< "$running"; then
        echo "旧双容器仍在运行，请按 docs/DEPLOYMENT_GUIDE.md 完成首次切换。" >&2
        exit 1
    fi
    if grep -qx local-party <<< "$running"; then
        image=$(docker inspect -f '{{.Config.Image}}' local-party)
        previous=${image#local-party-next:}
        ensure_idle
    fi
    if start; then
        echo "页面和房间服务健康检查通过，当前版本 $TAG"
    else
        echo "发布失败" >&2
        if [[ -n "$previous" ]]; then
            echo "正在恢复 $previous" >&2
            TAG="$previous" start || { echo "回滚失败，需要人工检查服务" >&2; exit 1; }
        fi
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
