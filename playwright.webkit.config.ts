import { defineConfig, devices } from '@playwright/test'
import base from './playwright.config'

// Opt in explicitly. Default discovery and the seven Chromium groups stay unchanged.
export default defineConfig({
  ...base,
  testDir: './e2e',
  testMatch: /\/(specs|compat)\/.*\.spec\.ts$/,
  timeout: 60_000,
  use: {
    ...base.use,
    ...devices['Desktop Safari'],
    launchOptions: process.env.PLAYWRIGHT_WEBKIT
      ? { executablePath: process.env.PLAYWRIGHT_WEBKIT }
      : {},
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'webkit', grep: /@webkit-core/ },
    { name: 'webkit-diagnostics', grep: /@webkit-diagnostics/ },
  ],
})
