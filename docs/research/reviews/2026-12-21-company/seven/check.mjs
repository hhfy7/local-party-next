import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL(process.argv[2] || 'seven.html').href
const browser = await chromium.launch({ channel: 'chromium' })
const errors = []
try {
  console.log('Chromium', browser.version())
  for (const [width, height, reduce] of [
    [1340, 860, false],
    [390, 844, false],
    [320, 568, true],
    [844, 390, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    })
    page.on('pageerror', e => errors.push(e.message.slice(0, 180)))
    page.on('request', r => {
      if (/^https?:/.test(r.url())) errors.push(r.url().slice(0, 100))
    })
    await page.goto(url)
    await page.waitForFunction(() => ready, null, { timeout: 6000 })
    assert.equal(await page.evaluate(() => paused), reduce)
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    )
    assert.equal(
      await page.evaluate(
        () =>
          document.querySelector('#demo').getBoundingClientRect().bottom <=
          innerHeight,
      ),
      true,
    )
    // Stop wall time without switching to the instant, reduced-motion controls.
    const stop = () =>
      page.evaluate(() => {
        cancelAnimationFrame(frame)
        frame = 0
      })
    await stop()
    await page.click('#clean')
    // Compare adjacent counts with the question hidden at the same instant.
    // This catches clipped or invisible seats, including those in a portrait crop.
    for (let id = 0; id < 5; id++) {
      await page.locator('nav button').nth(id).click()
      // A real unpressed mouse must steer without adding or removing a seat.
      const box = await page.locator('#picture').boundingBox()
      const move = (u, v) =>
        page.mouse.move(box.x + u * box.width, box.y + v * box.height)
      await move(0.7, 0.2)
      const sample = () =>
        page.evaluate(() => {
          if (!paused) for (let i = 0; i < 8; i++) step(1 / 30)
          return wind
            ? [wind.weather.weight, wind.weather.x, wind.weather.y]
            : [air.light, air.dx, air.dy]
        })
      const [power, x, y] = await sample()
      if (reduce) assert.equal(power, 0)
      else {
        assert.ok(power > 0 && power < 1, 'No hover response in scene ' + id)
        if (id === 0)
          assert.ok(
            x > 0.23 && y < -0.08,
            'The gull should follow the mouse in the sky',
          )
        await move(0.18, 0.49)
        const [, left, down] = await sample()
        assert.ok(
          left < x && down > y,
          'The scene must follow direction changes',
        )
        if (id === 0) {
          assert.ok(left < -0.13 && down > 0.1)
          await page.evaluate(() => {
            for (let i = 0; i < 34; i++) step(0.08)
          })
          const [light, dx, dy] = await sample()
          assert.ok(
            light < 0.02 && Math.hypot(dx, dy) < 0.01,
            'Bird did not settle',
          )
        }
        await page.locator('#picture').click()
        assert.ok(
          (await sample())[0] > power,
          'Click should be stronger than hover',
        )
      }
      assert.equal(await page.evaluate(() => count), 1)
      const result = await page.evaluate(id => {
        const seen = []
        let previous
        function after(seconds) {
          for (let i = 0; i < seconds * 4; i++) step(0.25)
        }
        function check(n) {
          if (
            count !== n ||
            words !== Number(n > 1) ||
            which !== id ||
            seats.some(
              (s, i) => s.p !== Number(i < n) || s.q !== 0 || s.wait !== 0,
            )
          )
            throw Error('Incorrect count ' + id + ' / ' + n)
        }
        const before = paused
        paused = true
        for (let n = 1; n <= 7; n++) {
          digits[n - 1].click()
          check(n)
          const data = ctx.getImageData(0, 0, width, height).data
          if (previous) {
            let diff = 0
            for (let j = 0; j < data.length; j += 4) {
              if (
                Math.abs(data[j] - previous[j]) +
                  Math.abs(data[j + 1] - previous[j + 1]) +
                  Math.abs(data[j + 2] - previous[j + 2]) >
                45
              )
                diff++
            }
            seen.push(diff)
          }
          previous = data
        }
        if (!$('plus').disabled) throw Error('No upper bound')
        digits[0].click()
        if (!$('minus').disabled) throw Error('No lower bound')
        paused = before
        if (!paused) {
          digits[6].click()
          step(0.34)
          if (!seats[1].p || seats[2].p || words !== 1)
            throw Error('Missing stagger')
          after(2)
          const hold = seats[1].p
          digits[3].click()
          if (seats[1].p !== hold) throw Error('Replayed first arrival')
          after(1)
          digits[6].click()
          after(8)
          check(7)
          digits[0].click()
          after(6)
          check(1)
        }
        return seen
      }, id)
      console.log(width, id, result.join(','))
      assert.ok(
        result.every(d => d > 5),
        'A new seat is not visible',
      )
    }
    if (reduce) assert.equal(await page.evaluate(() => frame), 0)
    await page.click('#plus')
    assert.match(await page.textContent('#status'), /2 人。今晚一起看什么？/)
    await page.click('#minus')
    assert.match(await page.textContent('#status'), /1 人。今晚看什么？/)
    await page.keyboard.press('5')
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(
      await page.evaluate(() => [
        which,
        count,
        seats.filter(s => s.p === 1).length,
      ]),
      [0, 5, 5],
    )
    await page.click('#expand')
    assert.equal(await page.locator('#back').isVisible(), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('#back').isVisible(), false)
    await page.click('#demo')
    await stop()
    const run = await page.evaluate(() => {
      const counts = new Set()
      for (let i = 0; i < 82; i++) {
        step(0.25)
        counts.add(count)
      }
      return [[...counts], demo, seats.every(s => s.p === 1), words, paused]
    })
    assert.deepEqual(run, [[1, 2, 3, 4, 5, 6, 7], null, true, 1, false])
    await page.click('#demo')
    await page.click('#pause')
    assert.equal(await page.evaluate(() => paused), true)
    await page.keyboard.press('3')
    assert.deepEqual(
      await page.evaluate(() => [
        count,
        demo,
        seats.filter(s => s.p === 1).length,
      ]),
      [3, null, 3],
    )
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('Five scenes and all seven counts OK')
} finally {
  await browser.close()
}
