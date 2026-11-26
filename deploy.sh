#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

usage() {
    echo "用法：./deploy.sh [build | rollback TAG | clean | help]"
}

build() {
    git pull --ff-only origin master
    TAG=$(git rev-parse --short HEAD)
    GIT_COMMIT_HASH=$TAG
    GIT_COMMIT_MESSAGE=$(git log -1 --format=%s)
    GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
    GIT_HAS_CHANGES=false
    if [[ -n "$(git status --porcelain)" ]]; then
        GIT_HAS_CHANGES=true
    fi
    export TAG GIT_COMMIT_HASH GIT_COMMIT_MESSAGE GIT_BRANCH GIT_HAS_CHANGES
    docker compose build
    echo "镜像已构建，版本 $TAG"
}

start() {
    docker compose up -d --no-build --pull never --wait --wait-timeout 90
    echo "前后端健康检查通过，当前版本 $TAG"
}

clean() {
    docker image prune -f --filter 'label=org.opencontainers.image.title=local-party-next'
}

case "${1:-deploy}" in
    deploy) build; start; clean ;;
    build) build ;;
    rollback)
        [[ $# -eq 2 ]] || { usage >&2; exit 2; }
        export TAG="$2"
        start
        ;;
    clean) clean ;;
    help|-h|--help) usage ;;
    *) usage >&2; exit 2 ;;
esac
