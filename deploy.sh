#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# A lock is shared by CI and manual rollbacks on this deployment host.
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/local-party-next-deploy.lock"
flock -n 9 || { echo "已有部署正在执行" >&2; exit 1; }

usage() {
    echo "用法：DEPLOY_COMMIT=<已验证的完整 commit> ./deploy.sh [deploy | build]；./deploy.sh rollback TAG | clean | help"
}

build() {
    [[ "$(git branch --show-current)" == master ]] || { echo "生产工作区必须位于 master" >&2; exit 1; }
    [[ -z "$(git status --porcelain)" ]] || { echo "工作区非干净，拒绝部署" >&2; exit 1; }
    [[ "${DEPLOY_COMMIT:-}" =~ ^[0-9a-f]{40}$ ]] || { echo "必须指定已通过质量检查的完整 DEPLOY_COMMIT" >&2; exit 1; }
    git pull --ff-only origin master
    if [[ "$(git rev-parse HEAD)" != "$DEPLOY_COMMIT" ]]; then
        echo "master 已更新，跳过本次部署，等待新提交完成质量检查。"
        exit 0
    fi
    [[ -z "$(git status --porcelain)" ]] || exit 1
    TAG="$DEPLOY_COMMIT"
    export TAG GIT_COMMIT_HASH="$TAG" GIT_HAS_CHANGES=false
    docker compose build
    echo "镜像已构建，版本 $TAG"
}

previous_tag() {
    local back front
    back=$(docker inspect -f '{{.Config.Image}}' lp-backend 2>/dev/null || true)
    front=$(docker inspect -f '{{.Config.Image}}' lp-frontend 2>/dev/null || true)
    if [[ -n "$back" && -n "$front" && "${back##*:}" == "${front##*:}" ]]; then
        printf '%s' "${back##*:}"
    fi
}

resume_backend() {
    docker compose exec -T local-party-backend node -e "fetch('http://127.0.0.1:4000/maintenance/resume',{method:'POST'}).catch(()=>{})" >/dev/null 2>&1 || true
}

ensure_idle() {
    if ! docker compose ps --status running --services | grep -qx 'local-party-backend'; then return; fi
    local active
    if active=$(docker compose exec -T local-party-backend node -e "fetch('http://127.0.0.1:4000/maintenance/drain',{method:'POST'}).then(async r=>{if(!r.ok) throw Error();console.log((await r.json()).activeRooms)}).catch(()=>process.exit(1))") && [[ "$active" == 0 ]]; then
        return
    fi
    if [[ "${ALLOW_ACTIVE_ROOMS:-0}" == 1 ]]; then
        echo "已显式允许维护窗口内替换现有服务"
        return
    fi
    resume_backend
    echo "存在观影会话或无法确认空闲，已取消本次发布；请等待房间空闲或在通知用户后的维护窗口发布。" >&2
    exit 1
}

start() {
    docker compose up -d --no-build --pull never --wait --wait-timeout 90
}

switch_version() {
    local previous
    previous=$(previous_tag)
    ensure_idle
    if start; then
        resume_backend
        echo "前后端健康检查通过，当前版本 $TAG"
    else
        echo "发布未通过健康检查" >&2
        if [[ -n "$previous" && "$previous" != "$TAG" ]]; then
            echo "正在回滚至 $previous" >&2
            TAG="$previous" start || { echo "回滚失败，需要人工检查服务" >&2; exit 1; }
        else
            resume_backend
        fi
        exit 1
    fi
}

clean() {
    # Only untagged project layers; previous tagged releases remain available.
    docker image prune -f --filter 'label=org.opencontainers.image.title=local-party-next'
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
