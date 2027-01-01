import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { loginAdmin } from '../e2e/fixtures/auth-helper.ts'
import { createPartyServer } from '../packages/server/src/application.ts'
import { hash } from './admin-key.mts'

// Start the application directly so no developer .env or disk database is loaded.
const host = '127.0.0.1'
const password = randomBytes(32).toString('base64url')
process.env.LP_TRUSTED_PROXY = ''
const party = await createPartyServer(undefined, ':memory:', hash(password))
let vite
let browser
try {
  party.httpServer.listen(0, host)
  await once(party.httpServer, 'listening')
  const address = party.httpServer.address()
  if (!address || typeof address === 'string') throw Error('未获取到后端端口')
  process.env.PORT = String(address.port)
  vite = await createServer({
    root: resolve(import.meta.dirname, '../packages/client'),
    // tsx already loads TS. Watching Vite's temporary config bundle would restart us.
    configLoader: 'native',
    cacheDir: 'node_modules/.vite-admin',
    server: { host, port: 5174 },
    clearScreen: false,
  })
  await vite.listen()
  const baseURL = vite.resolvedUrls?.local[0]
  if (!baseURL) throw Error('未获取到前端地址')
  browser = await chromium.launch({
    headless: false,
    handleSIGINT: false,
    channel: 'chromium',
    ...(process.env.PLAYWRIGHT_CHROMIUM && {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM,
    }),
  })
  const page = await browser.newPage({ baseURL, viewport: null })
  await loginAdmin(page, password)
  console.log(
    `管理后台已登录 ${baseURL}admin\n同一测试环境的观影入口 ${baseURL}`,
  )
  console.log('使用内存数据库，按 Ctrl+C 结束调试。')
  // The terminal and Node's watcher can both forward Ctrl+C. Clean up only once.
  await new Promise<void>(resolve => {
    process.on('SIGINT', () => resolve())
    page.once('close', () => resolve())
  })
} finally {
  await browser?.close()
  await vite?.close()
  await party.close()
}
