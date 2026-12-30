// Compare production builds on the same machine. Keep six confirmed clients
// still while sampling the host so their rendering doesn't dominate the probe.
import { chromium, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { startProductionServer } from '../fixtures/production-server.mjs'

const dist = process.env.PERF_CLIENT_DIST
const server = await startProductionServer(
  ':memory:',
  dist ? resolve(dist) : undefined,
)
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const page = await browser.newPage({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(server.base)
  await page.getByLabel('你的昵称').fill('房主')
  await button('创建并进入').click()
  const art = page.locator('.empty-cinema .screening-art')
  await art.waitFor()
  for (let i = 1; i < 7; i++) {
    const peer = await browser.newPage({ reducedMotion: 'reduce' })
    await peer.goto(page.url())
    await peer.getByPlaceholder('例如: Jack').fill('成员' + i)
    await peer.getByRole('button', { name: '进入房间' }).click()
    await peer.getByRole('button', { name: '邀请朋友' }).waitFor()
  }
  await page.getByText('7 人在线', { exact: true }).waitFor()
  console.log('Chromium', browser.version())
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    for (const scene of ['星蚀', '晴海']) {
      await button('外观').click()
      await page.getByRole('switch', { name: '夜场模式' }).click()
      await page.keyboard.press('Escape')
      await page.mouse.move(2, 2)
      await expect(art.locator('.scene-previous')).toHaveCount(0)
      await page.waitForTimeout(950)
      if (process.env.PERF_SHOTS)
        await page.locator('.empty-cinema').screenshot({
          path: resolve(process.env.PERF_SHOTS, width + '-' + scene + '.png'),
        })
      const sample = await art.evaluate(
        node =>
          new Promise(done => {
            const box = node.getBoundingClientRect()
            const gaps = []
            let start, last
            function frame(time) {
              if (last !== undefined) gaps.push(time - last)
              start ??= time
              last = time
              if (time - start < 2200) {
                node.dispatchEvent(
                  new PointerEvent('pointermove', {
                    bubbles: true,
                    pointerType: 'mouse',
                    clientX:
                      box.x + box.width * (0.5 + 0.36 * Math.sin(time * 0.004)),
                    clientY:
                      box.y +
                      box.height * (0.38 + 0.18 * Math.cos(time * 0.004)),
                  }),
                )
                requestAnimationFrame(frame)
              } else {
                gaps.sort((a, b) => a - b)
                done({
                  frames: gaps.length,
                  p95: Math.round(gaps[Math.floor(0.95 * gaps.length)]),
                  over50: gaps.filter(n => n > 50).length,
                })
              }
            }
            requestAnimationFrame(frame)
          }),
      )
      console.log(width, scene, sample)
    }
  }
} finally {
  await browser.close()
  await server.close()
}
