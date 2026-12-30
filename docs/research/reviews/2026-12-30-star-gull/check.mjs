import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const browser = await chromium.launch()
const errors = []
try {
  console.log('Chromium', browser.version())
  for (const [width, height] of [
    [1280, 812],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    const touch = width < 1000
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: touch,
    })
    page.on('pageerror', err => errors.push(err.message))
    page.on('request', r => {
      if (r.url().startsWith('http')) errors.push(r.url())
    })
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(6000)
    await page.goto(
      pathToFileURL(resolve(process.argv[2], 'star-gull.html')).href,
    )
    await page.waitForSelector('.wings')
    const lamp = page.locator('.tower-lamp')
    const start = await lamp.boundingBox()
    const sample = () =>
      page.locator('.wings').evaluate(canvas => {
        const pixels = canvas
          .getContext('2d')
          .getImageData(400, 120, 340, 210).data
        let sum = 0
        for (let i = 3; i < pixels.length; i += 4) sum += pixels[i]
        return sum
      })
    assert.equal(await sample(), 0)
    const slider = page.getByRole('slider')
    const seek = async n => {
      await slider.fill(String(n))
      assert.equal(await slider.inputValue(), String(n))
      assert.deepEqual(await lamp.boundingBox(), start)
    }
    await seek(50)
    const first = await sample()
    await seek(76)
    const bright = await sample()
    assert.ok(bright > first && first > 0)
    await page.getByRole('button', { name: '原版' }).click()
    assert.equal(await page.locator('.wings').count(), 0)
    assert.equal(await slider.inputValue(), '76')
    await page.getByRole('button', { name: '星鸥' }).click()
    assert.equal(await sample(), bright)
    await seek(93)
    await seek(76)
    assert.equal(await sample(), bright)
    await seek(0)
    await page.clock.runFor(1200)
    assert.equal(await sample(), 0)
    const toggle = page.getByRole('switch')
    const flip = () => (touch ? toggle.tap() : toggle.press('Space'))
    await flip()
    await page.clock.runFor(340)
    await flip()
    await page.clock.runFor(1600)
    assert.equal(await sample(), 0)
    await flip()
    await page.clock.runFor(850)
    const peak = await sample()
    await page.clock.runFor(1750)
    const resting = await sample()
    assert.ok(peak > resting && resting > 0)
    const art = page.locator('.entry-art')
    const box = await art.boundingBox()
    const point = { position: { x: box.width * 0.42, y: box.height * 0.3 } }
    if (touch) await art.tap(point)
    else await art.click(point)
    await page.clock.runFor(310)
    assert.ok((await sample()) > resting)
    await page.clock.runFor(1600)
    assert.equal(await sample(), resting)
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    )
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('.wings').waitFor({ state: 'detached' })
    await flip()
    assert.equal(await toggle.isChecked(), false)
    assert.equal(await page.locator('.scene-dusk').count(), 0)
    await page.emulateMedia({
      reducedMotion: 'no-preference',
      forcedColors: 'active',
    })
    await flip()
    assert.equal(await toggle.isChecked(), true)
    assert.equal(await page.locator('.wings').count(), 0)
    assert.equal(
      await page.evaluate(() => localStorage.getItem('lp_theme')),
      null,
    )
    console.log(width, height, { first, bright, peak, resting })
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
