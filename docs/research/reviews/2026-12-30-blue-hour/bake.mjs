// Pre-render once, so the HTML does no pixel work during interaction.
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const pageFile = resolve(process.argv[2], 'blue-hour.html')
const browser = await chromium.launch({ args: ['--no-sandbox'] })
try {
  const page = await browser.newPage()
  await page.goto(pathToFileURL(pageFile).href)
  await page.waitForSelector('body[data-prepare]', { timeout: 30000 })
  const passes = await page.evaluate(() =>
    ['evening', 'midnight', 'sea'].map(id =>
      document.getElementById(id).toDataURL('image/webp', 0.973),
    ),
  )
  writeFileSync(
    pageFile,
    readFileSync(pageFile, 'utf8').replace(
      '<head>',
      () =>
        '<head><script>window.passes=' + JSON.stringify(passes) + '</script>',
    ),
  )
} finally {
  await browser.close()
}
