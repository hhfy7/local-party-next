import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import publicMediaHosts from '../shared/src/publicMediaHosts.json' with { type: 'json' }

import { getBuildInfo } from './scripts/build-info-utils.js'

const buildInfo = getBuildInfo()
const mediaOrigins = publicMediaHosts
  .map(host => {
    // Only these origins can use the legacy native media loading path.
    const domain = host.replace(/^\*\./, '')
    if (
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
      /\.(?:localhost|local|internal|lan|home|test|invalid|arpa|onion)$/.test(
        domain,
      )
    )
      throw new Error('公开媒体主机需要使用完整的公网域名')
    return 'https://' + host
  })
  .join(' ')

export default defineConfig(({ command }) => ({
  // 如果是本地开发(serve)，基础路径就是根目录 /
  // 如果是打包发布(build)，基础路径就是你公网子目录 /local-party/
  base: command === 'serve' ? '/' : '/local-party/', // 开发环境用根路径，生产打包用子路径
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'public-media-policy',
      transformIndexHtml(html) {
        return html.replace('__PUBLIC_MEDIA_ORIGINS__', mediaOrigins)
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
