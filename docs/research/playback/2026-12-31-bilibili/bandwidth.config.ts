import { defineConfig } from '@playwright/test'
import project from '../../../../playwright.config'

export default defineConfig({
  ...project,
  testDir: '.',
  testMatch: 'bandwidth.spec.ts',
  webServer: [project.webServer!].flat().map(server => ({
    ...server,
    cwd: process.cwd(),
  })),
})
