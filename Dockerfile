FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS base
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/client/package.json ./packages/client/
COPY packages/server/package.json ./packages/server/
ARG npm_config_registry
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile

COPY packages ./packages
ARG GIT_COMMIT_HASH=unknown
ARG GIT_HAS_CHANGES=true
RUN pnpm build

FROM base AS runtime
ARG GIT_COMMIT_HASH=unknown
LABEL org.opencontainers.image.title="local-party-next" org.opencontainers.image.revision=$GIT_COMMIT_HASH
ENV NODE_ENV=production CLIENT_DIST=/app/public LP_DATABASE=/app/data/local-party.sqlite GIT_COMMIT_HASH=$GIT_COMMIT_HASH
COPY --from=builder /app/packages/server/dist/app.cjs ./
COPY --from=builder /app/packages/client/dist/ ./public/
RUN mkdir -m 700 /app/data && chown node:node /app/data
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=5 \
  CMD node -e "Promise.all(['/health', '/local-party/'].map(path => fetch('http://127.0.0.1:4000' + path))).then(rs => process.exit(rs.every(r => r.ok) ? 0 : 1))"
CMD ["node", "app.cjs"]
