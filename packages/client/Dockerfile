# --- Build Stage ---
FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS builder

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/client/package.json ./packages/client/

RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY packages/client ./packages/client

# Inject revision after dependency installation so releases share the frozen dependency layer.
ARG GIT_COMMIT_HASH=unknown
ARG GIT_HAS_CHANGES=false
ENV GIT_COMMIT_HASH=$GIT_COMMIT_HASH
ENV GIT_HAS_CHANGES=$GIT_HAS_CHANGES

WORKDIR /app/packages/client
RUN pnpm run build

# --- Production Stage (Nginx) ---
FROM nginx:1.28.0-alpine@sha256:30f1c0d78e0ad60901648be663a710bdadf19e4c10ac6782c235200619158284
LABEL org.opencontainers.image.title="local-party-next"

# 复制构建产物到 Nginx 目录
COPY --from=builder /app/packages/client/dist /usr/share/nginx/html/local-party

# 复制自定义 Nginx 配置 (用于 Docker 内部)
COPY packages/client/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
