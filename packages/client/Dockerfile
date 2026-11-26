# --- Build Stage ---
FROM node:24.22.3-alpine AS builder

# 构建参数（用于版本信息注入）
ARG GIT_COMMIT_HASH=unknown
ARG GIT_COMMIT_MESSAGE=unknown
ARG GIT_BRANCH=unknown
ARG GIT_HAS_CHANGES=false

# 设置环境变量
ENV GIT_COMMIT_HASH=$GIT_COMMIT_HASH
ENV GIT_COMMIT_MESSAGE=$GIT_COMMIT_MESSAGE
ENV GIT_BRANCH=$GIT_BRANCH
ENV GIT_HAS_CHANGES=$GIT_HAS_CHANGES

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/client/package.json ./packages/client/

RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY packages/client ./packages/client

WORKDIR /app/packages/client
RUN pnpm run build

# --- Production Stage (Nginx) ---
FROM nginx:alpine
LABEL org.opencontainers.image.title="local-party-next"

# 复制构建产物到 Nginx 目录
COPY --from=builder /app/packages/client/dist /usr/share/nginx/html/local-party

# 复制自定义 Nginx 配置 (用于 Docker 内部)
COPY packages/client/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
