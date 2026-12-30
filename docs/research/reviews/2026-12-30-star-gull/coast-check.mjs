import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const out = resolve(process.argv[2])
const url = pathToFileURL(out + '/coast.html').href
const browser = await chromium.launch()
const errors = []
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 1000,
    })
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', r => {
      if (r.url().startsWith('http')) errors.push(r.url())
    })
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(6000)
    await page.goto(url)
    const toggle = page.getByRole('switch')
    const flip = () => (width < 1000 ? toggle.tap() : toggle.press('Space'))
    const seek = async p => {
      await page.evaluate(v => window.sky.drag(v), p)
      await page.evaluate(() =>
        Promise.all(
          [...document.querySelectorAll('.scene-plane img')].map(img =>
            img.decode(),
          ),
        ),
      )
      return page.locator('.sky-flock').evaluate(node => {
        const { scale, translate } = getComputedStyle(node)
        return [Number(scale), translate]
      })
    }
    for (const room of [false, true]) {
      if (room) await page.locator('a[href="#room"]').click()
      await page.waitForSelector(room ? '.empty-cinema' : '.entry-art')
      const lamp = page.locator('.tower-lamp')
      const before = await lamp.boundingBox()
      assert.equal(await page.locator('.sky-sprite').count(), room ? 2 : 1)
      const mid = await seek(0.49)
      assert.ok(mid[0] > 0.5 && mid[0] < 0.56)
      await seek(0.76)
      assert.deepEqual(await lamp.boundingBox(), before)
      assert.equal(await page.locator('.wings').count(), 0)
      assert.equal(
        await page
          .locator('.sky-lead')
          .evaluate(el => getComputedStyle(el).opacity),
        '0',
      )
      assert.deepEqual(await seek(0.49), mid)
      await page.evaluate(() => window.sky.settle(false))
      await page.clock.runFor(1100)
      assert.equal(
        await page
          .locator('.sky-flock')
          .evaluate(el => getComputedStyle(el).scale),
        'none',
      )
      await flip()
      await page.clock.runFor(960)
      assert.equal(
        await page.locator('.sky-lead,.scene-dusk,.wings').count(),
        0,
      )
      assert.equal(
        await page.locator('.lobby-still').getAttribute('data-scene'),
        'night',
      )
      assert.equal(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
        true,
      )
      if (room)
        assert.equal(
          await page.locator('.screening-art').getAttribute('data-viewers'),
          '4',
        )
      await flip()
      await page.clock.runFor(1700)
      console.log(width, room ? 'lobby' : 'entry', mid)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await flip()
    assert.equal(await page.locator('.scene-dusk,.sky-lead,.wings').count(), 0)
    assert.equal(
      await page.evaluate(() => localStorage.getItem('lp_theme')),
      null,
    )
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
