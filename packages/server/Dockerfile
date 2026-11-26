FROM node:24.22.3-alpine
LABEL org.opencontainers.image.title="local-party-next"

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" && pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
WORKDIR /app/packages/server
RUN pnpm run build

EXPOSE 4000
CMD ["node", "dist/app.js"]
