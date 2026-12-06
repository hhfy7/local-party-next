FROM node:24.22.3-alpine AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile

FROM dependencies AS builder
COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
RUN pnpm --filter @local-party/server build

FROM dependencies AS runtime-dependencies
RUN CI=true pnpm install --prod --frozen-lockfile

FROM node:24.22.3-alpine AS runtime
LABEL org.opencontainers.image.title="local-party-next"
WORKDIR /app
ENV NODE_ENV=production
COPY --from=runtime-dependencies /app/node_modules ./node_modules
COPY --from=runtime-dependencies /app/packages/server/node_modules ./packages/server/node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/src/types.ts ./packages/shared/src/types.ts
COPY --from=builder /app/packages/server/package.json ./packages/server/package.json
COPY --from=builder /app/packages/server/dist ./packages/server/dist
USER node
WORKDIR /app/packages/server
EXPOSE 4000
CMD ["node", "dist/app.js"]
