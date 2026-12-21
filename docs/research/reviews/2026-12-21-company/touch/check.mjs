import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL(process.argv[2] || 'touch.html').href
const browser = await chromium.launch({ channel: 'chromium' })
const issues = []
try {
  console.log('Chromium', browser.version())
  for (const [width, height, mobile, reduce] of [
    [1350, 848, false, false],
    [390, 844, true, false],
    [320, 568, true, true],
    [844, 390, true, false],
    [768, 1024, true, false],
    [1024, 640, false, false],
    [667, 375, true, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    })
    page.on('pageerror', e => issues.push(String(e)))
    page.on('request', r => {
      if (/^https?:/.test(r.url()))
        issues.push('External request ' + r.url().slice(0, 80))
    })
    await page.goto(url)
    await page.waitForFunction(() => ready, null, { timeout: 6000 })
    const tap = sel => (mobile ? page.tap(sel) : page.click(sel))
    const box = () => page.locator('#film').boundingBox()
    const layout = () =>
      page.evaluate(() => ({
        fits:
          document.documentElement.scrollWidth <= innerWidth &&
          $('replay').getBoundingClientRect().bottom <= innerHeight + 1,
        primary: $('add').getBoundingClientRect().width,
        w: canvas.clientWidth,
        h: canvas.clientHeight,
        count,
        paused,
      }))
    const before = await layout()
    console.log(width, height, before)
    assert.ok(before.fits && before.primary >= 65)
    assert.equal(before.paused, reduce)
    if (reduce) {
      await tap('#add')
      assert.equal(await page.evaluate(() => scene.seats.seats[1].progress), 1)
      await tap('#less')
      await tap('#pause')
    }
    await tap('#format')
    const alt = await layout()
    assert.ok(alt.fits && Math.abs(alt.w / alt.h - before.w / before.h) > 0.28)
    await tap('#format')
    await tap('#clean')
    assert.equal(await page.evaluate(() => clean), true)
    await tap('#clean')
    if (width === 390 || width === 1350) {
      const session = await page.context().newCDPSession(page)
      for (let id = 0; id < 4; id++) {
        await tap('nav button:nth-child(' + (id + 1) + ')')
        const b = await box()
        const move = async (u, v, phase = 'touchMove') => {
          const x = b.x + u * b.width,
            y = b.y + v * b.height
          if (mobile)
            await session.send('Input.dispatchTouchEvent', {
              type: phase,
              touchPoints: phase === 'touchEnd' ? [] : [{ x, y }],
            })
          else await page.mouse.move(x, y)
        }
        await move(0.16, 0.38, 'touchStart')
        const x0 = await page.evaluate(() => scene.contact.toX)
        await move(0.8, 0.69)
        await page.waitForFunction(x => scene.contact.toX > x + 140, x0, {
          timeout: 2000,
        })
        await move(0.35, 0.35)
        await page.waitForFunction(
          () =>
            Math.abs(
              ((scene.contact.toX - view.x) * view.s) / canvas.width - 0.35,
            ) < 0.01,
          null,
          { timeout: 2000 },
        )
        const [power, pointer] = await page.evaluate(() => [
          scene.contact.strength,
          held,
        ])
        assert.equal(power, mobile ? 1 : 0.76)
        assert.equal(pointer !== null, mobile)
        // Trigger an arrival without releasing the pointer. This is what a
        // queued replay must do when it fires in the middle of a gesture.
        assert.ok(
          await page.evaluate(() => {
            const active = held,
              aim = scene.contact.toX
            change(2)
            const ok =
              scene.contact.toX === aim &&
              active === held &&
              scene.contact.strength > 0
            change(1)
            scene.seats.settle()
            return ok
          }),
        )
        if (mobile) await move(0.35, 0.35, 'touchEnd')
        await page.waitForFunction(() => held === null)
        await tap('#add')
        assert.equal(await page.evaluate(() => count), 2)
        assert.equal(
          await page.evaluate(() => $('hello').classList.contains('show')),
          true,
        )
        if (id === 3)
          assert.ok(
            await page.evaluate(
              () =>
                $('hello').getBoundingClientRect().left >
                canvas.getBoundingClientRect().left + canvas.clientWidth * 0.5,
            ),
          )
        // Deterministic elapsed time: each additional person must affect the
        // visible crop even with text, weather and the clock held constant.
        const result = await page.evaluate(() => {
          pause(true)
          const output = []
          for (let i = 1; i <= 7; i++) {
            change(i)
            scene.paint(0, view, false)
            const pixels = ctx.getImageData(
              0,
              0,
              canvas.width,
              canvas.height,
            ).data
            let hash = 1
            for (let q = 0; q < pixels.length; q += 4) {
              hash = Math.imul(
                hash ^ pixels[q] ^ (pixels[q + 1] << 8) ^ (pixels[q + 2] << 16),
                16777619,
              )
            }
            output.push(hash)
          }
          return output
        })
        assert.equal(new Set(result).size, 7)
        assert.ok(await page.locator('#add').isDisabled())
        await tap('#less')
        assert.equal(await page.evaluate(() => count), 6)
        await tap('#replay')
        assert.ok(
          await page.evaluate(() => !paused && count === 1 && plan === 'once'),
        )
        await page.evaluate(() => {
          // Fast-forward the same display loop without sleeping between shots.
          const advance = n => {
            for (let i = 0; i < n; i++) {
              cancelAnimationFrame(raf)
              raf = 0
              frame((stamp || performance.now()) + 64)
            }
          }
          advance(32)
          if (
            count !== 2 ||
            plan !== null ||
            scene.seats.seats[1].progress <= 0
          )
            throw Error('replay failed')
          const p = scene.seats.seats[1].progress
          change(3)
          if (scene.seats.seats[1].progress !== p)
            throw Error('first companion restarted')
          change(1)
          scene.seats.settle()
          stamp = 0
        })
      }
      await tap('#auto')
      assert.equal(await page.evaluate(() => plan), 'all')
      await page.evaluate(() => {
        for (let n = 0; n < 6; n++) {
          cancelAnimationFrame(raf)
          raf = 0
          delay = 0.001
          frame((stamp || performance.now()) + 64)
          stamp = 0
        }
      })
      assert.ok(await page.evaluate(() => count === 7 && plan === null))
      await tap('nav button:nth-child(1)')
      assert.ok(
        await page.evaluate(
          () => count === 7 && scene.seats.seats.every(s => s.progress === 1),
        ),
      )
    }
    await tap('#pause')
    assert.ok(await page.evaluate(() => paused && raf === 0))
    await page.close()
  }
  assert.deepEqual(issues, [])
  console.log(
    'Passed layouts, hover, touch drag, replay, count changes, pause and offline check.',
  )
} finally {
  await browser.close()
}
