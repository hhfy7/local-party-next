import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

import { getBuildInfo } from './scripts/build-info-utils.mts'

const buildInfo = getBuildInfo()

export default defineConfig(({ command, mode }) => ({
  // 如果是本地开发(serve)，基础路径就是根目录 /
  // 如果是打包发布(build)，基础路径就是你公网子目录 /local-party/
  base: command === 'serve' ? '/' : '/local-party/', // 开发环境用根路径，生产打包用子路径
  plugins: [
    react(),
    tailwindcss(),
    // Playwright shares one loopback server. Give each browser context its
    // own test address so unrelated tests don't share admission budgets.
    mode === 'e2e' && {
      name: 'e2e-client-addresses',
      configureServer(server) {
        let nextAddress = 0
        server.middlewares.use((request, response, next) => {
          if (
            !request.url?.startsWith('/socket.io/') &&
            !request.url?.startsWith('/api/admin/')
          )
            return next()
          const saved = request.headers.cookie?.match(
            /(?:^|; )lp_peer=([a-f0-9]{1,4})(?:;|$)/,
          )?.[1]
          const peer = saved ?? (++nextAddress).toString(16)
          if (!saved)
            response.setHeader(
              'Set-Cookie',
              'lp_peer=' + peer + '; Path=/; HttpOnly; SameSite=Lax',
            )
          request.headers['x-forwarded-for'] =
            request.headers['x-e2e-network'] === 'shared'
              ? '192.0.2.1'
              : '2001:db8::' + peer
          next()
        })
      },
    },
    {
      name: 'client-build-time',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'build-time.txt',
          source: buildInfo.buildTime,
        })
      },
    },
  ],
  optimizeDeps: {
    include: ['react-error-boundary', 'zustand/vanilla', 'hash-wasm'],
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api/admin/': { target: `http://127.0.0.1:${process.env.PORT || 4000}` },
      '/socket.io': {
        target: `http://127.0.0.1:${process.env.PORT || 4000}`,
        ws: true,
      },
    },
  },
  // 注入全局变量
  define: {
    __BUILD_INFO__: JSON.stringify(buildInfo),
  },
}))
