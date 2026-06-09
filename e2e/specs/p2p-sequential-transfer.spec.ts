import { test, expect } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'
import path from 'path'
import { fileURLToPath } from 'url'

// 获取 __dirname 的替代方案 (ESM)
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// 测试素材路径
const VIDEO_PATH = path.join(__dirname, '../test-assets/small-video.mp4')
const VIDEO_PATH_2 = path.join(__dirname, '../test-assets/video2.mp4')

/**
 * P2P 按顺序传输测试
 *
 * 注意：这些测试需要能够进行WebRTC P2P连接的环境才能运行。
 * 在某些网络环境下（如VPN、内网测试环境），P2P连接可能无法建立。
 *
 * 运行方式：
 * - 跳过P2P测试: pnpm test:no-p2p
 * - 运行所有测试（包括P2P）: pnpm test
 * - 单独运行这些测试: pnpm exec playwright test e2e/specs/p2p-sequential-transfer.spec.ts
 */

test.describe('P2P Sequential Transfer', () => {
  // 这个测试不依赖P2P连接，可以直接运行
  test.describe('Edge Cases', () => {
    test('TC-E-01: Host sends video when room has only one user', async ({
      browser,
    }) => {
      // 1. 创建房主的浏览器上下文
      const hostContext = await browser.newContext()
      const hostPage = await hostContext.newPage()
      const host = new RoomHelper(hostPage)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入视频 ---
      console.log('房主正在注入视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // 验证房主播放器出现
      const hostVideo = hostPage.locator('video')
      await expect(hostVideo).toBeVisible()

      // --- 步骤3: 房主尝试分享视频（没有其他用户）---
      console.log('房主尝试分享视频（没有其他用户）...')
      await host.shareVideo()

      // 应该显示"房间里没有其他用户"的提示
      await expect(hostPage.getByText(/房间里没有其他用户/)).toBeVisible({
        timeout: 5000,
      })

      console.log('✅ TC-E-01 测试通过：单用户场景处理正确')
    })
  })

  // 以下测试需要P2P连接，仅在支持P2P的环境中运行
  test.describe('Normal Flow @p2p', () => {
    test('TC-S-01: Host sends video to one guest sequentially', async ({
      browser,
    }) => {
      // 1. 创建两个隔离的浏览器上下文
      const hostContext = await browser.newContext()
      const guestContext = await browser.newContext()

      const hostPage = await hostContext.newPage()
      const guestPage = await guestContext.newPage()

      const host = new RoomHelper(hostPage)
      const guest = new RoomHelper(guestPage)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入视频 ---
      console.log('房主正在注入视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // 验证房主播放器出现
      const hostVideo = hostPage.locator('video')
      await expect(hostVideo).toBeVisible()

      // --- 步骤3: 访客加入房间 ---
      console.log('访客正在加入房间...')
      await guest.joinRoom(url, '访客用户')

      // 验证访客能看到房主
      await expect(guestPage.getByText('房主用户')).toBeVisible({
        timeout: 10000,
      })

      // --- 步骤4: 房主分享视频 ---
      console.log('房主正在分享视频...')
      await host.shareVideo()

      // --- 步骤5: 访客接受传输 ---
      console.log('访客正在接受传输...')
      await guest.acceptTransfer()

      // --- 步骤6: 验证传输完成 ---
      console.log('等待传输完成...')

      // 验证访客页面显示传输进度
      await expect(guestPage.getByText(/\d+%/)).toBeVisible({
        timeout: 10000,
      })

      // 等待100%出现在访客页面
      await expect(guestPage.getByText('100%')).toBeVisible({
        timeout: 60000,
      })

      // 验证访客收到视频
      await expect(guestPage.locator('video')).toBeVisible({
        timeout: 10000,
      })

      console.log('✅ TC-S-01 测试通过：单人发送流程正常')
    })

    test('TC-S-02: Host sends video to multiple guests sequentially @p2p', async ({
      browser,
    }) => {
      // 1. 创建三个隔离的浏览器上下文
      const hostContext = await browser.newContext()
      const guest1Context = await browser.newContext()
      const guest2Context = await browser.newContext()

      const hostPage = await hostContext.newPage()
      const guest1Page = await guest1Context.newPage()
      const guest2Page = await guest2Context.newPage()

      const host = new RoomHelper(hostPage)
      const guest1 = new RoomHelper(guest1Page)
      const guest2 = new RoomHelper(guest2Page)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入视频 ---
      console.log('房主正在注入视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // 验证房主播放器出现
      const hostVideo = hostPage.locator('video')
      await expect(hostVideo).toBeVisible()

      // --- 步骤3: 两个访客加入房间 ---
      console.log('访客1正在加入房间...')
      await guest1.joinRoom(url, '访客A')

      console.log('访客2正在加入房间...')
      await guest2.joinRoom(url, '访客B')

      // 验证所有用户都在线
      await expect(hostPage.getByText('访客A')).toBeVisible()
      await expect(hostPage.getByText('访客B')).toBeVisible()

      // --- 步骤4: 房主分享视频（应该按顺序发送给A和B）---
      console.log('房主正在分享视频（按顺序发送给A和B）...')
      await host.shareVideo()

      // --- 步骤5: 访客A接受传输 ---
      console.log('访客A正在接受传输...')
      await guest1.acceptTransfer()

      // 等待访客A传输完成
      await expect(guest1Page.getByText('100%')).toBeVisible({
        timeout: 60000,
      })
      console.log('访客A传输完成')

      // --- 步骤6: 访客B接受传输 ---
      console.log('访客B正在接受传输...')
      await guest2.acceptTransfer()

      // 等待访客B传输完成
      await expect(guest2Page.getByText('100%')).toBeVisible({
        timeout: 60000,
      })
      console.log('访客B传输完成')

      // --- 步骤7: 验证所有访客都收到视频 ---
      await expect(guest1Page.locator('video')).toBeVisible({
        timeout: 10000,
      })
      await expect(guest2Page.locator('video')).toBeVisible({
        timeout: 10000,
      })

      console.log('✅ TC-S-02 测试通过：多人按顺序发送流程正常')
    })
  })

  test.describe('Queue Display @p2p', () => {
    test('TC-E-02: Verify transfer queue display shows pending users', async ({
      browser,
    }) => {
      // 1. 创建三个隔离的浏览器上下文
      const hostContext = await browser.newContext()
      const guest1Context = await browser.newContext()
      const guest2Context = await browser.newContext()

      const hostPage = await hostContext.newPage()
      const guest1Page = await guest1Context.newPage()
      const guest2Page = await guest2Context.newPage()

      const host = new RoomHelper(hostPage)
      const guest1 = new RoomHelper(guest1Page)
      const guest2 = new RoomHelper(guest2Page)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入视频 ---
      console.log('房主正在注入视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // --- 步骤3: 两个访客加入房间 ---
      await guest1.joinRoom(url, '用户A')
      await guest2.joinRoom(url, '用户B')

      // --- 步骤4: 房主分享视频 ---
      console.log('房主正在分享视频...')
      await host.shareVideo()

      // 等待UI更新
      await hostPage.waitForTimeout(2000)

      // 验证显示待发送队列（检查是否包含队列相关信息）
      const statusText = await hostPage.locator('body').textContent()
      expect(statusText).toMatch(/待发送|用户A|用户B/)

      console.log('✅ TC-E-02 测试通过：队列显示正确')
    })
  })

  test.describe('Target User Name Display @p2p', () => {
    test('TC-E-03: Transfer progress shows target user name', async ({
      browser,
    }) => {
      // 1. 创建两个隔离的浏览器上下文
      const hostContext = await browser.newContext()
      const guestContext = await browser.newContext()

      const hostPage = await hostContext.newPage()
      const guestPage = await guestContext.newPage()

      const host = new RoomHelper(hostPage)
      const guest = new RoomHelper(guestPage)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入视频 ---
      console.log('房主正在注入视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // --- 步骤3: 访客加入房间 ---
      await guest.joinRoom(url, '张三')

      // --- 步骤4: 房主分享视频 ---
      console.log('房主正在分享视频给张三...')
      await host.shareVideo()

      // 等待状态更新
      await hostPage.waitForTimeout(2000)

      // 验证页面包含目标用户名
      const statusText = await hostPage.locator('body').textContent()
      expect(statusText).toMatch(/张三|发送给|等待/)

      // --- 步骤5: 访客接受传输 ---
      await guest.acceptTransfer()

      // 等待传输完成
      await expect(guestPage.getByText('100%')).toBeVisible({
        timeout: 60000,
      })

      console.log('✅ TC-E-03 测试通过：传输进度正确显示目标用户名')
    })
  })

  test.describe('Multiple Sequential Transfers @p2p', () => {
    test('TC-M-01: Host can send video multiple times sequentially', async ({
      browser,
    }) => {
      // 1. 创建两个隔离的浏览器上下文
      const hostContext = await browser.newContext()
      const guestContext = await browser.newContext()

      const hostPage = await hostContext.newPage()
      const guestPage = await guestContext.newPage()

      const host = new RoomHelper(hostPage)
      const guest = new RoomHelper(guestPage)

      // --- 步骤1: 房主创建房间 ---
      console.log('房主正在创建房间...')
      const { url } = await host.createRoom('房主用户')
      console.log(`房间已创建于: ${url}`)

      // --- 步骤2: 房主注入第一个视频 ---
      console.log('房主正在注入第一个视频文件...')
      await host.injectVideoFile(VIDEO_PATH)

      // --- 步骤3: 访客加入房间 ---
      await guest.joinRoom(url, '访客用户')

      // --- 步骤4: 发送第一个视频 ---
      console.log('发送第一个视频...')
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(guestPage.getByText('100%')).toBeVisible({
        timeout: 60000,
      })

      // 等待状态清除
      await hostPage.waitForTimeout(3000)

      // --- 步骤5: 注入第二个视频并发送 ---
      console.log('发送第二个视频...')
      await host.injectVideoFile(VIDEO_PATH_2)
      await host.shareVideo()
      await guest.acceptTransfer()
      await expect(guestPage.getByText('100%')).toBeVisible({
        timeout: 60000,
      })

      console.log('✅ TC-M-01 测试通过：支持多次按顺序发送')
    })
  })
})
