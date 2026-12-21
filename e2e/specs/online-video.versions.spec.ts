import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  cards,
  deferVideoPreload,
  offline,
  recommend,
  serveRange,
} from '../fixtures/online'
import { RoomHelper } from '../fixtures/room-helper'

const red = readFileSync('e2e/test-assets/version-red.mp4')
const blue = readFileSync('e2e/test-assets/version-blue.mp4')

function catalogue(site: 'archive' | 'commons') {
  const id = 'LPVersion-' + randomUUID()
  const file = join(tmpdir(), id)
  let media = red
  return {
    url:
      site === 'archive'
        ? 'https://archive.org/details/' + id
        : 'https://commons.wikimedia.org/wiki/File:' + id,
    change: async (state: 'original' | 'preferred' | 'replaced') => {
      media = state === 'replaced' ? blue : red
      await writeFile(file, state)
    },
    async serve(page: Page) {
      let requests = 0
      await offline(page)
      await page.route(
        'https://{archive.org,upload.wikimedia.org}/**/*.mp4',
        route => {
          requests++
          return serveRange(route, media)
        },
      )
      return () => requests
    },
    close: () => unlink(file),
  }
}

for (const site of ['archive', 'commons'] as const) {
  test(
    site + ' 晚加入与刷新核对原版，换版不下载，恢复后可重试',
    async ({ page, browser }) => {
      const item = catalogue(site)
      await item.change('original')
      const peer = await browser.newPage()
      try {
        const hostLoads = await item.serve(page)
        const memberLoads = await item.serve(peer)
        const { url } = await new RoomHelper(page).createRoom('房主用户')
        await page.getByRole('button', { name: '粘贴选片' }).click()
        await page.getByLabel('视频链接').fill(item.url)
        await page.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        const healthy = hostLoads()
        await item.change('replaced')
        await new RoomHelper(peer).joinRoom(url, '成员', true)
        const removed = peer.getByText('原视频已不可用，请联系房主重新选片')
        await expect(removed).toBeVisible()
        await expect(page.getByText('1/2 可播放')).toBeVisible()
        await expect(page.getByText('加载异常', { exact: true })).toBeVisible()
        expect(memberLoads()).toBe(0)
        await item.change('original')
        await peer.getByRole('button', { name: '重试', exact: true }).click()
        await expect(page.getByText('2/2 可播放')).toBeVisible()
        expect(memberLoads()).toBeGreaterThan(0)
        const prior = memberLoads()
        await item.change('replaced')
        await peer.reload()
        await expect(removed).toBeVisible()
        await expect(page.getByText('1/2 可播放')).toBeVisible()
        expect(memberLoads()).toBe(prior)
        expect(hostLoads()).toBe(healthy)
        await item.change('original')
        await peer.reload()
        await expect(page.getByText('2/2 可播放')).toBeVisible()
        const restored = memberLoads()
        await item.change('replaced')
        await page.getByRole('button', { name: '离开房间' }).click()
        await expect(peer.getByRole('button', { name: '换片' })).toBeEnabled()
        await peer.getByRole('button', { name: '播放', exact: true }).click()
        await expect
          .poll(() =>
            peer
              .locator('video')
              .evaluate((v: HTMLVideoElement) => v.currentTime),
          )
          .toBeGreaterThan(0.5)
        expect(memberLoads()).toBe(restored)
        await peer.reload()
        await expect(peer.getByText('原视频已不可用，请重新选片')).toBeVisible()
        await expect(peer.getByText('0/1 可播放')).toBeVisible()
      } finally {
        await peer.close()
        await item.close()
      }
    },
  )

  test(
    site + ' 晚加入的手机可在核对原版后点按加载暂停画面',
    async ({ page, browser }) => {
      const item = catalogue(site)
      await item.change('original')
      const phone = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      })
      try {
        await item.serve(page)
        await item.serve(phone)
        await deferVideoPreload(phone, true)
        const { url } = await new RoomHelper(page).createRoom('房主用户')
        await page.getByRole('button', { name: '粘贴选片' }).click()
        await page.getByLabel('视频链接').fill(item.url)
        await page.getByRole('button', { name: '放入房间' }).click()
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        await page.locator('video').evaluate((v: HTMLVideoElement) => {
          v.currentTime = 3
        })
        await new RoomHelper(phone).joinRoom(url, '手机成员', true)
        const load = phone.getByRole('button', { name: '点击加载画面' })
        await expect(load).toBeInViewport({ timeout: 10000 })
        await load.tap()
        await expect(page.getByText('2/2 可播放')).toBeVisible()
        const video = phone.locator('video')
        await expect(video).toHaveJSProperty('videoWidth', 192)
        await expect(video).toHaveJSProperty('currentTime', 3)
        await expect(video).toHaveJSProperty('paused', true)
        await expect(phone.locator('body')).not.toHaveAttribute(
          'data-played',
          'true',
        )
      } finally {
        await phone.close()
        await item.close()
      }
    },
  )
  for (const entry of ['待播', '推荐', '首页'] as const) {
    test(site + ' ' + entry + '确认时保留原转码', async ({ page, context }) => {
      const item = catalogue(site)
      await item.change('original')
      try {
        await item.serve(page)
        if (entry === '待播') {
          await new RoomHelper(page).createRoom('房主用户')
          await page.getByRole('button', { name: '粘贴选片' }).click()
          await page.getByLabel('视频链接').fill(item.url)
          await page.getByRole('button', { name: '加入待播' }).click()
          await page.getByRole('button', { name: '待播 1' }).click()
          const play = page
            .getByRole('dialog')
            .getByRole('button', { name: '放入房间' })
          await item.change('replaced')
          await play.click()
          await expect(
            page.getByText('原视频已不可用，请重新选片'),
          ).toBeVisible()
          await item.change('preferred')
          await play.click()
        } else if (entry === '推荐') {
          await new RoomHelper(page).createRoom('房主用户')
          await recommend(page, item.url)
          const play = cards(page).getByRole('button', { name: '放入房间' })
          await expect(play).toBeEnabled()
          await item.change('preferred')
          await play.click()
        } else {
          await context.grantPermissions(['clipboard-write', 'clipboard-read'])
          await page.goto('/')
          await page.getByPlaceholder('例如: Jack').fill('房主用户')
          await page.getByRole('heading', { name: /和朋友一起看/ }).click()
          await page.evaluate(
            url => navigator.clipboard.writeText(url),
            item.url,
          )
          await page.keyboard.press('ControlOrMeta+v')
          await expect(
            page
              .getByRole('group', { name: '影片预览' })
              .getByRole('heading', { name: /LPVersion/ }),
          ).toBeVisible()
          await item.change('preferred')
          await page.getByRole('button', { name: '创建并放入影片' }).click()
        }
        await expect(page.getByText('1/1 可播放')).toBeVisible()
        await expect(page.locator('video')).toHaveAttribute(
          'src',
          /\/feature\.mp4$/,
        )
      } finally {
        await item.close()
      }
    })
  }
}
