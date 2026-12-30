import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const dir = resolve(process.argv[2])
const url = pathToFileURL(dir + '/blue-hour.html').href
const browser = await chromium.launch({ args: ['--no-sandbox'] })
console.log('Chromium', browser.version())
const errors = []
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } })
    p.on('pageerror', err => errors.push(err.message))
    p.on('request', req => {
      if (req.url().startsWith('http')) errors.push('remote request')
    })
    await p.clock.install({ time: 0 })
    await p.clock.pauseAt(6000)
    await p.goto(url)
    await p.waitForSelector('body[data-prepare]')
    const tick = ms => p.clock.runFor(ms)
    const value = () => p.evaluate(() => window.sky.position)
    const press = () =>
      p.evaluate(() => document.querySelector('[role=switch]').click())
    const select = i =>
      p.evaluate(i => document.querySelectorAll('nav button')[i].click(), i)
    const drag = pos => p.evaluate(pos => window.sky.drag(pos), pos)
    await press()
    await tick(320)
    const split = await value()
    assert(split > 0.3 && split < 0.43)
    await press()
    await tick(64)
    assert((await value()) < split)
    await tick(1500)
    assert.equal(await value(), 0)
    const track = await p.locator('.eclipse-track').boundingBox()
    const { x, y, width: w, height: h } = track
    await p.mouse.move(x + h / 2, y + h / 2)
    await p.mouse.down()
    await p.mouse.move(x + h / 2 + (w - h) * 0.8, y + h / 2)
    assert((await value()) > 0.7)
    await p.mouse.move(x + h / 2 + (w - h) * 0.25, y + h / 2)
    await p.mouse.up()
    await tick(1500)
    assert.equal(await value(), 0)
    const ratio = await p.evaluate(() => {
      function Y(s) {
        const c = s
          .match(/[0-9]+/g)
          .map(t => t / 255)
          .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05
      }
      let min = 21,
        lastY = 2
      const main = document.querySelector('main')
      for (let j = 0; j <= 100; j++) {
        window.sky.drag(j / 100)
        const style = getComputedStyle(main)
        const back = Y(style.backgroundColor)
        if (back > lastY) throw new Error('brightness jump at ' + j)
        lastY = back
        for (const key of ['--body', '--muted']) {
          const ink = Y(style.getPropertyValue(key))
          min = Math.min(min, Math.max(ink / back, back / ink))
        }
      }
      return min
    })
    console.log(width, height, 'min label on page', ratio.toFixed(3))
    assert(ratio >= 4.5)
    for (const mode of [0, 1, 2]) {
      await select(mode)
      const rects = []
      for (const pos of [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0]) {
        await drag(pos)
        const state = await p.evaluate(() => {
          const $ = sel => document.querySelector(sel)
          const rect = sel => {
            const { x, y, width, height } = $(sel).getBoundingClientRect()
            return [x, y, width, height]
          }
          return {
            plane: rect('.lobby-still'),
            night: rect('#midnight'),
            dusk: rect('#evening'),
            lamp: rect('.beacon'),
            art: rect('.screening-art'),
            opacity: [
              $('#evening').style.opacity,
              $('#midnight').style.opacity,
              $('#sea').style.opacity,
            ],
            over: document.documentElement.scrollWidth - innerWidth,
          }
        })
        assert.equal(state.over, 0)
        assert.deepEqual(state.plane, state.night)
        assert.deepEqual(state.plane, state.dusk)
        if (rects.length) assert.deepEqual(state.lamp, rects[0].lamp)
        rects.push(state)
      }
      assert.deepEqual(rects, rects.slice().reverse())
      const {
        plane: [x, y, w, h],
        art: [u, v, aw, ah],
      } = rects[0]
      const m = [x + (w * 437) / 1200 - u, y + (h * 153) / 800 - v]
      const edge = Math.min(m[0], m[1], aw - m[0], ah - m[1]) - (w * 24) / 1200
      console.log(
        views(mode),
        'moon margin',
        Math.round(edge),
        'px, lamp drift 0, identical return',
      )
      if (width === 390 || width === 1440) {
        await drag(1)
        if (mode === 1) {
          await p.evaluate(() => document.querySelector('.guest').click())
          await p.waitForSelector('.boat i')
          await p.evaluate(() =>
            document.getAnimations().forEach(a => {
              if (a.effect.getTiming().iterations === 1) a.finish()
            }),
          )
          assert.equal(
            await p.locator('.lobby-question').textContent(),
            '今晚一起看什么？',
          )
        }
        await tick(1500)
        await p.screenshot({
          path: dir + '/' + width + '-' + views(mode) + '.png',
        })
      }
    }
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await tick(80)
    await press()
    await tick(16)
    assert.equal(await value(), 1)
    assert.equal(
      await p.locator('#midnight').evaluate(e => e.style.opacity),
      '1',
    )
    assert(await p.locator('#time').isDisabled())
    await press()
    await tick(16)
    assert.equal(await value(), 0)
    assert.equal(await p.evaluate(() => localStorage.getItem('lp_theme')), null)
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log('passed')
} finally {
  await browser.close()
}
function views(i) {
  return ['home', 'room', 'sky'][i]
}
