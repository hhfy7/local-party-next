import { expectMinPx } from '../fixtures/layout'
import { expect, test } from '@playwright/test'
import { doubleTapPicture, RoomHelper } from '../fixtures/room-helper'
import { testVideo } from '../fixtures/sized-video'

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
})

test.beforeEach(async ({ page }) => {
  const room = new RoomHelper(page)
  await room.createRoom('小周')
  await room.injectVideoFile(testVideo)
  await expect(page.locator('.cinema-player')).toHaveAttribute(
    'data-frame-ready',
    'true',
  )
})

test('@release 触屏单点只收放控件，双击和按钮各只切换一次，暂停和恢复时画面始终没有叠加播放图标', async ({
  page,
}) => {
  const panel = page.getByRole('region', { name: '视频播放器' })
  const picture = panel.locator('.player-picture')
  const video = panel.locator('video')
  const play = panel.getByRole('button', { name: '播放', exact: true })
  const pause = panel.getByRole('button', { name: '暂停', exact: true })
  // Observe even a transient glyph that is gone by the next assertion.
  await panel.evaluate(el => {
    const v = el.querySelector('video')!
    el.setAttribute('data-events', '')
    for (const type of ['pause', 'play'])
      v.addEventListener(type, () => {
        el.setAttribute(
          'data-events',
          el.getAttribute('data-events') + type + ' ',
        )
      })
    new MutationObserver(records => {
      if (
        records.some(r =>
          [...r.addedNodes].some(
            n =>
              n instanceof Element &&
              n.matches('.player-feedback, .player-play-mark'),
          ),
        )
      )
        el.setAttribute('data-flashed', 'true')
    }).observe(el, { childList: true, subtree: true })
  })
  // Only compare the vector control, independent of the decoded movie and fonts.
  await page.addStyleTag({
    content: '.cinema-player .player-controls { background: #060e1a }',
  })
  const visual = { maxDiffPixels: 12 }
  await expect(panel.locator('.player-play-mark')).toHaveCount(0)
  await play.tap()
  await expect(pause).toBeEnabled()
  await expect(pause).toHaveScreenshot('pause.png', visual)
  const controls = panel.locator('.player-controls')
  await picture.tap()
  await expect(controls).toHaveCSS('opacity', '0')
  await expect(panel).toHaveAttribute('data-events', 'play ')
  await picture.tap()
  await expect(controls).toHaveCSS('opacity', '1')
  await expect(video).toHaveJSProperty('paused', false)
  await pause.tap()
  await expect(play).toBeEnabled()
  await expect(video).toHaveJSProperty('paused', true)
  await expect(play).toHaveScreenshot('play.png', visual)
  await picture.tap()
  await expect(controls).toHaveCSS('opacity', '0')
  await expect(panel).toHaveAttribute('data-events', 'play pause ')
  await doubleTapPicture(page)
  await expect(video).toHaveJSProperty('paused', false)
  await doubleTapPicture(page)
  await expect(panel).toHaveAttribute('data-events', 'play pause play pause ')
  await expect(play).toBeEnabled()
  await expect(panel).not.toHaveAttribute('data-flashed', 'true')
})

test('@release 双语字幕与控件分隔，触屏拒绝系统全屏后在页面展开，返回保留原画面', async ({
  page,
}) => {
  const player = page.locator('.cinema-player')
  const video = player.locator('video')
  const original = await video.elementHandle()
  await page
    .getByLabel('选择字幕文件')
    .setInputFiles('e2e/test-assets/test.srt')
  const captions = player.getByRole('button', { name: '显示字幕' })
  await expect(captions).toHaveAttribute('aria-pressed', 'true')
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2
  })
  await expect
    .poll(() =>
      video.evaluate(
        (v: HTMLVideoElement) =>
          (v.textTracks[0]?.activeCues?.[0] as VTTCue)?.text,
      ),
    )
    .toContain('你好')
  const full = player.getByRole('button', { name: '全屏', exact: true })
  const checkControls = async () => {
    await expect
      .poll(() =>
        player.evaluate(el => {
          const v = el.querySelector('video')!.getBoundingClientRect()
          const controls = el
            .querySelector('.player-controls')!
            .getBoundingClientRect()
          return v.height > 0 && v.bottom <= controls.top + 1
        }),
      )
      .toBe(true)
    for (const name of ['播放', '静音', '显示字幕', /^(退出)?全屏$/]) {
      const target = player.getByRole('button', { name, exact: true })
      await expect(target).toBeInViewport({ ratio: 0.99 })
      const box = (await target.boundingBox())!
      expectMinPx(Math.min(box.width, box.height), 44)
      await target.tap({ trial: true })
    }
  }
  await checkControls()
  await player.evaluate(el => {
    el.requestFullscreen = () =>
      Promise.reject(new DOMException('denied', 'NotAllowedError'))
  })
  await full.tap()
  await expect(player).toHaveAttribute('data-page-fullscreen', 'true')
  await page.setViewportSize({ width: 844, height: 390 })
  await checkControls()
  await captions.tap()
  await expect(captions).toHaveAttribute('aria-pressed', 'false')
  await captions.tap()
  await expect(captions).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(player).toHaveAttribute('data-page-fullscreen', 'false')
  await page.setViewportSize({ width: 320, height: 650 })
  await checkControls()
  await expect(full).toBeEnabled()
  expect(
    await original.evaluate(el => el === document.querySelector('video')),
  ).toBe(true)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(video).toHaveJSProperty('currentTime', 2)
})
