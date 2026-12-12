FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS manifests
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"

FROM manifests AS dependencies
RUN pnpm install --frozen-lockfile

FROM dependencies AS builder
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
RUN pnpm --filter @local-party/server build

FROM manifests AS runtime-dependencies
RUN pnpm install --prod --frozen-lockfile

FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runtime
LABEL org.opencontainers.image.title="local-party-next"
WORKDIR /app
ENV NODE_ENV=production
COPY --chown=node:node --from=runtime-dependencies /app/node_modules ./node_modules
COPY --chown=node:node --from=runtime-dependencies /app/packages/server/node_modules ./packages/server/node_modules
COPY --chown=node:node --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=node:node --from=builder /app/packages/shared/src/types.ts ./packages/shared/src/types.ts
COPY --chown=node:node --from=builder /app/packages/server/package.json ./packages/server/package.json
COPY --chown=node:node --from=builder /app/packages/server/dist ./packages/server/dist
RUN mkdir -p /app/data && chown node:node /app/data
USER node
WORKDIR /app/packages/server
EXPOSE 4000
CMD ["node", "dist/app.js"]
