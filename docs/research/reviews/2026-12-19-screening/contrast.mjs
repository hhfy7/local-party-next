// Production build, default Chromium DPR (1). Measure the actual crop under
// each glyph. A bounding-box sample would include unrelated bright clouds.
import { chromium, expect } from '@playwright/test'
import {
  root,
  startProductionServer,
} from '../../../../e2e/fixtures/production-server.mjs'

const sizes = [
  '1920x1080',
  '1440x900',
  '1440x605',
  '1280x720',
  '1024x768',
  '991x370',
  '844x390',
  '820x1180',
  '820x860',
  '800x600',
  '667x375',
  '600x960',
  '600x561',
  '600x375',
  '599x900',
  '599x790',
  '599x561',
  '568x320',
  '560x560',
  '510x550',
  '475x455',
  '412x702',
  '390x844',
  '390x420',
  '320x568',
  '320x270',
]
const server = await startProductionServer()
const browser = await chromium.launch()
const results = []

async function measure(page) {
  const { clip, labels } = await page.evaluate(async () => {
    await document.fonts.ready
    const labels = []
    const selector =
      '.entry-title h1,.entry-title h1 span,.entry-paste > *,.entry-description,.lobby-content h2,.lobby-content p:not(.lobby-recovery),.lobby-recovery > span,.lobby-content button'
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.top >= innerHeight || r.bottom <= 0)
        continue
      const style = getComputedStyle(el)
      labels.push({
        label: el.textContent.trim().slice(0, 9),
        left: Math.max(0, Math.floor(r.left)),
        top: Math.max(0, Math.floor(r.top)),
        right: Math.min(innerWidth, Math.ceil(r.right)),
        bottom: Math.min(innerHeight, Math.ceil(r.bottom)),
        ink: style.color.match(/\d+/g).map(Number),
        target:
          parseFloat(style.fontSize) >=
          (Number(style.fontWeight) >= 700 ? 56 / 3 : 24)
            ? 3
            : 4.5,
      })
    }
    const x = Math.min(...labels.map(t => t.left))
    const y = Math.min(...labels.map(t => t.top))
    const width = Math.max(...labels.map(t => t.right)) - x
    const height = Math.max(...labels.map(t => t.bottom)) - y
    return { clip: { x, y, width, height }, labels }
  })
  const images = []
  for (const ink of ['transparent', 'black', 'white']) {
    const style = await page.addStyleTag({
      content:
        '.entry-title *, .lobby-content * { -webkit-text-fill-color:' +
        ink +
        '!important; text-shadow:none!important; text-decoration:none!important }',
    })
    images.push((await page.screenshot({ clip })).toString('base64'))
    await style.evaluate(el => el.remove())
  }
  return page.evaluate(
    async ({ images, clip, labels }) => {
      const { x, y, width, height } = clip
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      const [bg, black, white] = await Promise.all(
        images.map(async data => {
          const image = new Image()
          image.src = 'data:image/png;base64,' + data
          await image.decode()
          ctx.drawImage(image, 0, 0)
          return ctx.getImageData(0, 0, width, height).data
        }),
      )
      function linear(byte) {
        const s = byte / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      function luminance(bytes, i = 0) {
        return (
          0.05 +
          0.2126 * linear(bytes[i]) +
          0.7152 * linear(bytes[i + 1]) +
          0.0722 * linear(bytes[i + 2])
        )
      }
      // Descendants first. The full stop is amber, the rest of the title white.
      const used = new Uint8Array(width * height)
      return labels
        .reverse()
        .map(t => {
          const fg = luminance(t.ink)
          let ratio = Infinity
          for (let row = t.top; row < t.bottom; row++) {
            for (let column = t.left; column < t.right; column++) {
              const index = (row - y) * width + column - x
              const i = index * 4
              if (
                used[index] ||
                white[i] -
                  black[i] +
                  white[i + 1] -
                  black[i + 1] +
                  white[i + 2] -
                  black[i + 2] <=
                  3 * 128
              )
                continue
              used[index] = 1
              const behind = luminance(bg, i)
              ratio = Math.min(
                ratio,
                Math.max(behind, fg) / Math.min(behind, fg),
              )
            }
          }
          return { label: t.label, ratio, target: t.target }
        })
        .filter(t => Number.isFinite(t.ratio))
    },
    { images, clip, labels },
  )
}

async function check(page, phase) {
  for (const scene of ['晴海', '星蚀', '海岸', '沙丘', '山林']) {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.getByRole('button', { name: '外观', exact: true }).click()
    await page
      .getByRole('button', { name: '选择' + scene + '候场画面' })
      .click()
    await page.keyboard.press('Escape')
    await page.locator('.lobby-still').evaluate(el => el.decode())
    for (const size of sizes) {
      const [width, height] = size.split('x').map(Number)
      await page.setViewportSize({ width, height })
      const labels = await measure(page)
      if (!labels.length)
        throw new Error([phase, scene, size, 'no labels'].join(' '))
      results.push(...labels.map(t => ({ phase, scene, size, ...t })))
    }
    console.log(phase, scene, results.length)
  }
}

try {
  const options = { colorScheme: 'light', reducedMotion: 'reduce' }
  const host = await browser.newPage(options)
  await host.goto(server.base)
  await host.getByLabel('你的昵称').fill('小林')
  await check(host, 'entry')
  await host.getByRole('button', { name: '创建并进入' }).click()
  await expect(host.getByLabel('聊天消息')).toBeVisible()
  await check(host, 'lobby')
  const guest = await browser.newPage({ ...options, hasTouch: true })
  await guest.goto(host.url())
  await guest.getByLabel('你的昵称').fill('阿禾')
  await guest.getByRole('button', { name: '进入房间' }).click()
  await expect(guest.getByLabel('聊天消息')).toBeVisible()
  await check(guest, 'waiting')
  await host
    .locator('#hidden-file-input')
    .setInputFiles(root + 'e2e/test-assets/small-video.mp4')
  await host.getByRole('button', { name: '确认打开' }).click()
  await expect(
    guest.getByRole('button', { name: '打开同一文件' }),
  ).toBeVisible()
  await check(guest, 'match')
  await host.reload()
  await expect(
    host.getByRole('button', { name: '重新打开原文件' }),
  ).toBeVisible()
  await check(host, 'resume')
  const failures = results.filter(t => t.ratio < t.target)
  console.table(failures)
  for (const target of [3, 4.5]) {
    const group = results.filter(t => t.target === target)
    console.log(
      'minimum',
      target,
      group.length,
      group.sort((a, b) => a.ratio - b.ratio)[0],
    )
  }
  if (failures.length) process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}
