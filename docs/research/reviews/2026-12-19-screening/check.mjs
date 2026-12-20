// 静态原型回归。不读写系统剪贴板，不连接真实房间或外部影片平台。
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'

const pageURL =
  process.argv[2] || new URL('./preview.html', import.meta.url).href
const browser = await chromium.launch()
const bili =
  '【海上日落-哔哩哔哩】 https://www.bilibili.com/video/BV1PnnK61E6r/?p=2&share_source=copy'
const yt = 'https://youtu.be/dQw4w9WgXcQ?t=8'
try {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
    [768, 1024],
    [667, 375],
    [320, 568],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 1200,
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    })
    page.setDefaultTimeout(4000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      window.reads = 0
      window.copied = []
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async readText() {
            window.reads++
            if (window.manual)
              throw new DOMException('denied', 'NotAllowedError')
            if (window.delay)
              return new Promise(resolve => {
                window.resolveRead = resolve
              })
            return window.link
          },
          async writeText(text) {
            window.copied.push(text)
          },
          async write(items) {
            window.copied.push(items[0])
          },
        },
      })
    })
    await page.goto(pageURL)
    const el = q => page.locator(q)
    const act = name =>
      el('[data-act="' + name + '"]:visible')
        .first()
        .click()
    const role = name => el('[data-view="' + name + '"]').click()
    const paste = (text, selector = 'body') =>
      el(selector)
        .first()
        .evaluate((target, text) => {
          const data = new DataTransfer()
          data.setData('text/plain', text)
          return !target.dispatchEvent(
            new ClipboardEvent('paste', {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            }),
          )
        }, text)
    const noModal = () =>
      expect(el('dialog[open]')).toHaveCount(0, { timeout: 500 })
    const heightLab = () => el('.lab').evaluate(n => n.offsetHeight)
    const bar = await heightLab()
    assert.equal(await page.evaluate(() => window.reads), 0)
    await page.evaluate(t => {
      window.link = t
    }, bili)
    await act('pick')
    await noModal()
    await expect(el('.quick:visible')).toContainText('P2')
    await act('removeQuick')
    await act('more')
    await el('[data-field=room]:visible').fill('周末放映室')
    await el('[data-field=password]:visible').fill('1234')
    for (const selector of ['nick', 'room', 'password'])
      assert.equal(
        await paste(bili, '[data-field=' + selector + ']:visible'),
        false,
      )
    assert.equal(await paste(bili), true)
    await noModal()
    await expect(el('.quick:visible')).toContainText('P2')
    assert.equal(await paste(bili + ' ' + yt), false)
    await expect(el('[data-field=password]:visible')).toHaveValue('1234')
    await expect(el('[data-field=room]:visible')).toHaveValue('周末放映室')
    await act('removeQuick')
    await page.evaluate(() => {
      window.manual = true
    })
    await act('pick')
    await noModal()
    const manual = el('.paste-field:visible')
    await manual.fill('https://example.org/incorrect')
    await expect(el('.paste-warning:visible')).not.toBeEmpty()
    await manual.fill(yt)
    await expect(el('.quick:visible')).toContainText('YouTube')
    await act('removeQuick')
    await page.evaluate(() => {
      window.manual = false
      window.delay = true
    })
    await act('pick')
    await paste(yt)
    await page.evaluate(t => {
      window.delay = false
      window.resolveRead(t)
    }, bili)
    await expect(el('.quick:visible')).toContainText('YouTube')
    await act('removeQuick')
    await act('submit')
    await expect(el('.room-name:visible')).toContainText('周末放映室')
    assert.equal(await heightLab(), bar)
    await act('addGuest')
    await expect(el('.screen:visible .meter')).toHaveText('2/7')
    await el('.compose input:visible').fill('留着')
    assert.equal(await paste(bili, '.compose input:visible'), false)
    assert.equal(await paste(bili), true)
    await noModal()
    await expect(el('.source-card:visible')).toContainText('P2')
    await expect(el('.compose input:visible')).toHaveValue('留着')
    await role(1)
    await expect(el('.source-card:visible')).toHaveCount(0)
    assert.equal(await paste(yt), false)
    await role(0)
    await act('chooseCandidate')
    await expect(el('.screen:visible .meter')).toHaveText('1/2 可播放')
    const top = () =>
      el('.landscape:visible').evaluate(
        n => n.getBoundingClientRect().top + scrollY,
      )
    const y = await top()
    await expect(el('.screen:visible .meter')).toHaveText('2/2 可播放')
    assert.equal(await heightLab(), bar)
    assert.ok(Math.abs((await top()) - y) < 0.5, '加载完成后播放器应保持原位')
    await act('play')
    await role(1)
    await expect(el('.screen:visible .members')).toContainText('跟随房主')
    await act('play')
    await role(0)
    await expect(el('.screen:visible .members')).toContainText('临时暂停')
    await expect(el('.play:visible')).toHaveText('暂停')
    await expect(el('.compose input:visible')).toHaveValue('留着')
    await expect(el('[data-msg]')).toHaveCount(0)
    await act('play')
    await act('change')
    await act('pick')
    await noModal()
    await expect(el('.source-card:visible')).toContainText('P2')
    await act('cancelSource')
    await expect(el('.movie:visible')).toHaveCount(1)
    await expect(el('.source-card:visible')).toHaveCount(0)
    // 待播只出现在房主一侧。置顶后跟随影片，删除最后一项后收起入口。
    await el('#scenario').selectOption('queue')
    await role(1)
    await expect(el('[data-act=queue]:visible')).toHaveCount(0)
    await role(0)
    await act('queue')
    await act('first:1')
    const first = el('#sheet li').first()
    await expect(first).toContainText('山那边')
    await expect(first).toBeFocused()
    await act('remove:1')
    await expect(first).toContainText('山那边')
    await act('useQueue')
    await expect(el('.film-name:visible')).toContainText('山那边')
    await expect(el('.play:visible')).toHaveText('播放')
    await act('queue')
    await act('remove:0')
    await noModal()
    await expect(el('[data-act=queue]:visible')).toHaveCount(0)
    if (width === 390) {
      // 等待控件真正隐去，点进度条原来的位置只能唤醒，不能暂停或跳转。
      await act('play')
      const movie = el('.movie:visible')
      await expect(movie).toHaveClass(/idle/, { timeout: 4500 })
      const track = await el('.seek:visible').boundingBox()
      await page.touchscreen.tap(
        track.x + track.width * 0.85,
        track.y + track.height / 2,
      )
      await page.waitForTimeout(410)
      await expect(el('.play:visible')).toHaveText('暂停')
      assert.ok(Number(await el('.seek:visible').inputValue()) < 8)
      await movie.tap({ position: { x: 170, y: 80 } })
      await expect(el('.play:visible')).toHaveText('播放')
    }
    if (width === 1440) {
      // 退出动效期间面板可能仍可见，只认重新打开且已显示片尾文案的那一次。
      await el('#reset').click()
      await el('#scenario').selectOption('queue')
      await act('queue')
      await act('first:1')
      await el('#sheet .actions [data-act=close]').click()
      await act('play')
      await expect(el('#sheet[open]')).toContainText('稍后再说', {
        timeout: 6000,
      })
      await expect(el('#sheet li').first()).toContainText('山那边')
      await el('#sheet .actions [data-act=close]').click()
      await expect(el('.play:visible')).toHaveText('重播')
      await expect(el('[data-act=queue]:visible')).toContainText('待播 3')
    }
    if (width === 1440 || width === 390) {
      await el('#scenario').selectOption('home')
      await act('submit')
      await act('invite')
      await act('copyInvite:link')
      const copied = await page.evaluate(() => window.copied[0])
      const expected = await page.evaluate(() => window.invitationKit.link())
      assert.equal(copied, expected)
      assert.ok(!copied.includes('file:') && !copied.includes('#token='))
      await act('copyInvite:card')
      if (await page.evaluate(() => !!window.ClipboardItem)) {
        const data = await page.evaluate(async () => {
          const item = window.copied[1]
          return Promise.all(
            ['text/plain', 'text/html'].map(async type =>
              (await item.getType(type)).text(),
            ),
          )
        })
        assert.equal(data[0], expected)
        assert.ok(
          data[1].includes('href="' + expected + '"') &&
            data[1].includes('cover.jpg'),
        )
      } else await expect(el('.copy-result input')).toHaveValue(expected)
      await act('guestLink')
      await act('submit')
      await expect(el('[data-side="0"]')).toBeVisible()
      await expect(el('.screen:visible .meter')).toHaveText('2/7')
      await el('.compose input:visible').fill(copied)
      await act('send')
      await expect(el('.messages:visible .bubble')).toHaveText(copied)
      await act('friendSuggest')
      await expect(el('.messages:visible')).toContainText('放入房间')
      await act('put:1')
      await role(1)
      await expect(el('.messages:visible')).toContainText('本场已选中')
      await role(0)
      await act('finishLoad')
      await act('play')
      await role(1)
      await expect(el('.messages:visible')).toContainText('本场正在看')
    }
    if (width === 667) {
      await el('#scenario').selectOption('home')
      const moving = await page.evaluate(() => {
        for (const step of [
          'submit',
          'addGuest',
          'pickDemo',
          'chooseCandidate',
        ]) {
          const target = [
            ...document.querySelectorAll('[data-act="' + step + '"]'),
          ].find(b => b.offsetWidth)
          target.click()
        }
        const stage = document.querySelector('.screen:not([hidden]) .landscape')
        return [
          stage.classList.contains('show-film'),
          stage.getAnimations().some(a => a.playState === 'running'),
        ]
      })
      assert.deepEqual(
        moving,
        [true, false],
        '确认放片立即接替未完成的入房动画',
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      width +
        '×' +
        height +
        ' 通过剪贴板、候选、两人加入和播放、暂停、换片取消和待播',
    )
    await page.close()
  }
} finally {
  await browser.close()
}
