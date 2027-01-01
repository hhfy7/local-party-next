// Capture real production UI with independent local members and a repository test video.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { root, startProductionServer } from '../fixtures/production-server.mts'

interface AxeRule {
  id: string
  impact: string | null
  nodes: { target: (string | string[])[] }[]
}

declare global {
  interface Window {
    axe?: {
      version: string
      run(): Promise<{ violations: AxeRule[]; incomplete: AxeRule[] }>
    }
  }
}

async function runAudit() {
  if (!window.axe) throw Error('axe 未加载')
  const { violations, incomplete } = await window.axe.run()
  return {
    version: window.axe.version,
    violations: violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      targets: nodes.map(node => node.target),
    })),
    incomplete: incomplete.map(rule => rule.id),
  }
}

const directory =
  process.env.CINEMA_SCREENSHOTS ?? join(root, 'test-results/cinema')
await mkdir(directory, { recursive: true })
const server = await startProductionServer()
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : {}),
})
try {
  const host = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
  })
  const theme = async (mode: 'light' | 'dark') => {
    const appearance = host.getByRole('button', { name: '外观' })
    const inRoom = await appearance.isVisible()
    if (inRoom) await appearance.click()
    const toggle = host.getByRole('switch', { name: '夜场模式' })
    if ((await toggle.isChecked()) !== (mode === 'dark')) await toggle.click()
    if (inRoom) await host.keyboard.press('Escape')
    await expect(host.locator('html')).toHaveAttribute('data-theme', mode)
    await expect(host.locator('.scene-previous')).toHaveCount(0)
  }
  const audit: Record<string, Awaited<ReturnType<typeof runAudit>>> = {}
  const capture = async (name: string, page = host) => {
    // Sample settled controls without disabling the scene's idle motion.
    await page.evaluate(async () => {
      await document.fonts.ready
      const still = document.querySelector<HTMLImageElement>('.lobby-still')
      if (still) await still.decode()
    })
    await page.waitForTimeout(440)
    await page.screenshot({ path: join(directory, name + '.png') })
    if (process.env.AXE_PATH) {
      if (!(await page.evaluate(() => !!window.axe)))
        await page.addScriptTag({ path: process.env.AXE_PATH })
      audit[name] = await page.evaluate(runAudit)
      const snapshot = await page.locator('body').ariaSnapshot()
      await writeFile(join(directory, name + '.txt'), snapshot)
    }
  }
  await host.goto(server.base)
  await theme('dark')
  await capture('night-home')
  await theme('light')
  await capture('light-home')
  await host.setViewportSize({ width: 390, height: 844 })
  await capture('mobile-home')
  await host.setViewportSize({ width: 1440, height: 900 })
  await host.getByRole('button', { name: /房间名和密码/ }).click()
  await host.getByLabel('你的昵称').fill('林')
  await host.getByLabel('房间名称').fill('周末放映室')
  await host.getByRole('button', { name: '创建并进入' }).click()
  await host.waitForURL('**/room/*')
  const members = []
  for (const name of ['苏', '陈', '宁']) {
    const guest = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    })
    await guest.goto(host.url())
    if (!members.length) {
      await guest.getByLabel('你的昵称').waitFor()
      await capture('light-invitation', guest)
    }
    await guest.getByLabel('你的昵称').fill(name)
    await guest.getByRole('button', { name: '进入房间' }).click()
    await expect(guest.getByRole('textbox', { name: '聊天消息' })).toBeVisible()
    members.push(guest)
  }
  await expect(host.getByRole('article')).toHaveCount(4)
  await theme('dark')
  await capture('night-lobby')
  await host.setViewportSize({ width: 390, height: 844 })
  await capture('mobile-lobby')
  await host.setViewportSize({ width: 1440, height: 900 })
  await theme('light')
  await capture('light-lobby')
  const path =
    process.env.CINEMA_VIDEO ?? join(root, 'e2e/test-assets/small-video.mp4')
  const [first, second, recipient] = members
  assert.ok(first && second && recipient)
  for (const page of [host, first, second]) {
    await page.locator('#hidden-file-input').setInputFiles(path)
    if (page === host)
      await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    await expect(page.locator('[data-frame-ready="true"]')).toBeVisible()
  }
  await expect(host.getByText('3/4 可播放')).toBeVisible()
  const video = host.locator('video')
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true
    await v.play()
    v.currentTime = 8
  })
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(8)
  await video.evaluate((v: HTMLVideoElement) => v.pause())
  for (const [page, message] of [
    [first, '今晚就看这部吧。'],
    [host, '准备好了，开始放映。'],
    [second, '这段画面真好看。'],
  ] as const) {
    await page.getByRole('textbox', { name: '聊天消息' }).fill(message)
    await page.getByRole('button', { name: '发送消息' }).click()
    await expect(host.getByText(message, { exact: true })).toBeVisible()
  }
  await capture('light-watch')
  await theme('dark')
  await capture('night-watch')
  await host.getByRole('button', { name: '收起房间侧栏' }).click()
  await capture('night-immersive')
  await host.keyboard.press('Escape')
  await host.getByRole('button', { name: '分享影片给成员' }).click()
  await expect(host.getByRole('dialog', { name: '分享影片' })).toBeVisible()
  await capture('night-share')
  await host.setViewportSize({ width: 390, height: 844 })
  await expect(host.getByRole('checkbox', { name: '邀请 宁' })).toBeInViewport()
  await capture('mobile-share')
  await host.keyboard.press('Escape')
  await expect(
    host.getByRole('button', { name: '分享影片给成员' }),
  ).toBeFocused()
  await host.setViewportSize({ width: 1440, height: 900 })
  await theme('light')
  await host.getByRole('button', { name: '分享影片给成员' }).click()
  await capture('light-share')
  await recipient.setViewportSize({ width: 390, height: 844 })
  await recipient.getByRole('button', { name: '聊天', exact: true }).click()
  await host.getByRole('checkbox', { name: /宁/ }).check()
  await host.getByRole('button', { name: '邀请 1 位成员' }).click()
  const invitation = recipient.getByRole('button', { name: /查看影片邀请/ })
  await expect(invitation).toBeInViewport()
  await capture('mobile-incoming', recipient)
  await invitation.click()
  await expect(
    recipient.getByRole('button', { name: '接受', exact: true }),
  ).toBeInViewport()
  await capture('mobile-share-card', recipient)
  await host.setViewportSize({ width: 390, height: 844 })
  await host.getByRole('button', { name: /^成员 · \d+$/ }).click()
  await expect(host.getByRole('textbox', { name: '聊天消息' })).toBeHidden()
  await theme('dark')
  await capture('night-mobile')
  await theme('light')
  await capture('light-mobile')
  await host
    .getByRole('button', { name: '聊天 · 影片分享', exact: true })
    .click()
  await host.setViewportSize({ width: 320, height: 270 })
  await expect(host.getByRole('textbox', { name: '聊天消息' })).toBeInViewport({
    ratio: 1,
  })
  await capture('short-screen')
  if (process.env.AXE_PATH) {
    await writeFile(
      join(directory, 'audit.json'),
      JSON.stringify(audit, null, 2),
    )
    if (Object.values(audit).some(entry => entry.violations.length))
      process.exitCode = 1
  }
  console.log('Actual production screenshots:', directory)
} finally {
  await browser.close()
  await server.close()
}
