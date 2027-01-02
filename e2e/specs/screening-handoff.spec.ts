import { expect, test } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.use({ viewport: { width: 320, height: 270 }, hasTouch: true })

test('极短屏从滚出视口的首页进房，候场原位淡入，下一次操作可立即打断', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (animation.id === 'scene-fade') {
        animation.pause()
        animation.currentTime = 65
      }
      return animation
    }
  })
  await new RoomHelper(page).createRoom('小林')
  const art = page.locator('.empty-cinema .screening-art')
  const state = await art.evaluate(el => ({
    opacity: Number(getComputedStyle(el).opacity),
    transform: getComputedStyle(el).transform,
  }))
  expect(state.transform).toBe('none')
  expect(state.opacity).toBeGreaterThan(0)
  expect(state.opacity).toBeLessThan(1)
  await page.keyboard.press('Tab')
  await expect(art).toHaveCSS('opacity', '1')
  await expect(page.getByRole('button', { name: '粘贴视频链接' })).toBeVisible()
})
