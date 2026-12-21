import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL(process.argv[2] || 'company.html').href
const browser = await chromium.launch({ channel: 'chromium' })
const errors = []
try {
  console.log('Chromium', browser.version())
  for (const [width, height, reduce] of [
    [1280, 800, false],
    [390, 844, false],
    [320, 568, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    })
    page.on('pageerror', e => errors.push(e.message.slice(0, 140)))
    page.on('request', r => {
      if (r.url().startsWith('http')) errors.push(r.url().slice(0, 100))
    })
    await page.goto(url)
    await page.waitForFunction(() => ready, null, { timeout: 5000 })
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
    assert.equal(await page.evaluate(() => paused), reduce)
    const stopClock = () =>
      page.evaluate(() => {
        cancelAnimationFrame(frame)
        frame = 0
      })
    const advance = seconds =>
      page.evaluate(seconds => {
        for (let i = 0; i < seconds * 2; i++) step(0.5)
      }, seconds)
    const state = () =>
      page.evaluate(() => [
        which,
        paired,
        subject,
        words,
        departure === null,
        autoplay,
      ])
    await stopClock()
    for (let i = 0; i < 4; i++) {
      await page.locator('nav button').nth(i).click()
      await page.click('#presence')
      if (!reduce) {
        await advance(3)
        const [, present, progress, title] = await state()
        assert.equal(present, true)
        assert.equal(title, 1)
        assert.ok(
          progress > 0 && progress < 1,
          'Arrival should still be visible after three seconds',
        )
        await advance(3)
      }
      assert.deepEqual(await state(), [i, true, 1, 1, true, false])
      assert.match(await page.textContent('#status'), /今晚一起看什么？/)
      await page.click('#clean')
      assert.equal(await page.textContent('#hint'), '')
      await page.click('#clean')
      await page
        .locator('nav button')
        .nth((i + 1) % 4)
        .click()
      assert.deepEqual(await state(), [(i + 1) % 4, true, 1, 1, true, false])
      await page.locator('nav button').nth(i).click()
      await page.click('#presence')
      if (!reduce) {
        await advance(1)
        await page.click('#presence')
        await advance(6)
        assert.deepEqual(await state(), [i, true, 1, 1, true, false])
        await page.click('#presence')
        await advance(4)
      }
      assert.deepEqual(await state(), [i, false, 0, 0, true, false])
      assert.match(await page.textContent('#status'), /今晚看什么？/)
    }
    if (reduce) assert.equal(await page.evaluate(() => frame), 0)
    await page.click('#replay')
    await stopClock()
    await advance(8)
    assert.deepEqual(await state(), [3, true, 1, 1, true, false])
    await page.locator('nav button').first().click()
    await page.click('#show')
    await stopClock()
    for (let i = 0; i < 4; i++) {
      await advance(i ? 9 : 8)
      assert.deepEqual(await state(), [i, true, 1, 1, true, true])
    }
    await advance(2)
    assert.deepEqual(await state(), [3, true, 1, 1, true, false])
    await page.click('#pause')
    assert.equal(await page.getAttribute('#pause', 'aria-label'), '播放')
    await page.close()
    console.log(width, height, reduce ? 'reduced motion' : 'motion', 'OK')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
