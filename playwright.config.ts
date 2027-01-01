import { scryptSync } from 'node:crypto'
import { rtcBrowserArgs } from './e2e/fixtures/rtc-browser'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e/specs',
  expect: {
    toHaveScreenshot: { pathTemplate: 'e2e/visual/{testFileName}/{arg}{ext}' },
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Isolate timed playback samples from other browser decode workloads.
  workers: 1,
  reporter: 'list',
  webServer: [
    {
      command:
        'pnpm --filter @local-party/server exec node --import ../../e2e/fixtures/bilibili.mts --import ../../e2e/fixtures/youtube.mts --import tsx src/app.ts',
      url: 'http://127.0.0.1:4310/',
      reuseExistingServer: false,
      env: {
        PORT: '4310',
        LP_DATABASE: ':memory:',
        LP_TRUSTED_PROXY: '127.0.0.1',
        LP_TEST_LOOPBACK: '1',
        LP_ADMIN_HASH:
          '0123456789abcdef0123456789abcdef:' +
          scryptSync(
            'cinema-test-only',
            Buffer.from('0123456789abcdef0123456789abcdef', 'hex'),
            64,
          ).toString('hex'),
      },
      gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 },
    },
    {
      command:
        'pnpm --filter @local-party/client exec vite --mode e2e --host 127.0.0.1 --port 4311 --strictPort --bypass-lock',
      url: 'http://127.0.0.1:4311/socket.io/?EIO=4&transport=polling',
      reuseExistingServer: false,
      env: { PORT: '4310' },
      gracefulShutdown: { signal: 'SIGTERM', timeout: 2000 },
    },
  ],
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:4311',
    trace: 'retain-on-failure',
    actionTimeout: 10000,
    launchOptions: {
      args: rtcBrowserArgs,
      ...(process.env.PLAYWRIGHT_CHROMIUM && {
        executablePath: process.env.PLAYWRIGHT_CHROMIUM,
      }),
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chromium' },
    },
  ],
})
