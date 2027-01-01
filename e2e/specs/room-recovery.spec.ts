import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

const original = 'e2e/test-assets/small-video.mp4'
const replacement = 'e2e/test-assets/portrait.mp4'
const connection = /\/socket\.io\//
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })

async function change(
  page: Page,
  file: string | { name: string; buffer: Buffer },
) {
  await page.locator('.video-stage').drop({
    files: typeof file === 'string' ? file : { ...file, mimeType: 'video/mp4' },
  })
  await button(page, '确认更换').click()
}

async function prepareDisconnect(page: Page) {
  let close!: () => Promise<void>
  await page.routeWebSocket(connection, client => {
    const server = client.connectToServer()
    close = async () => {
      await Promise.all([client.close(), server.close()])
    }
  })
  return async () => {
    await page.route(connection, route => route.abort())
    await close()
  }
}

test('P2P 同片重选与坏片保留原进度、字幕和待接受邀请，换片只发布一次', async ({
  page,
  browser,
}) => {
  test.setTimeout(45000)
  const host = new RoomHelper(page)
  const [friend, viewer] = await RoomHelper.openPair(browser)
  const publications: string[] = []
  page.on('websocket', socket =>
    socket.on('framesent', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('"publish_file"'))
        publications.push(payload)
    }),
  )
  try {
    const { url } = await host.createRoom('甲')
    await friend.joinRoom(url, '乙', true)
    await viewer.joinRoom(url, '丙', true)
    await host.injectVideoFile(original)
    await expect(friend.page.locator('.lobby-file')).toHaveText(
      'small-video.mp4',
    )
    await friend.injectVideoFile(original)
    await expect(page.getByText('2/3 可播放')).toBeVisible()
    await page
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    const track = friend.page.locator('video track')
    await expect(track).toHaveAttribute('label', 'test.srt')
    await page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.currentTime = 8
    })
    const position = () =>
      friend.page
        .locator('video')
        .evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect.poll(position).toBeCloseTo(8, 1)
    await host.openSharePicker()
    await page.getByLabel('邀请 丙').check()
    await button(page, /邀请 1 位成员/).click()
    const accept = button(viewer.page, '接受')
    await expect(accept).toBeVisible()
    expect(publications).toHaveLength(1)

    await change(page, { name: '另一份.mp4', buffer: await readFile(original) })
    await expect(page.getByText('已是房间当前影片')).toBeVisible()
    await expect(page.getByText('2/3 可播放')).toBeVisible()
    await expect(accept).toBeVisible()
    await change(page, { name: '坏片.mp4', buffer: Buffer.from('broken') })
    await expect(page.getByText('新影片无法播放，已保留原片')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'small-video.mp4' }),
    ).toBeVisible()
    await expect(accept).toBeEnabled()
    await expect(track).toHaveAttribute('label', 'test.srt')
    expect(await position()).toBeCloseTo(8, 1)
    expect(publications).toHaveLength(1)

    await change(page, replacement)
    await expect(viewer.page.locator('.lobby-file')).toHaveText('portrait.mp4')
    await expect(track).toHaveCount(0)
    await expect(viewer.page.getByText('分享已取消')).toBeVisible()
    await expect(accept).toHaveCount(0)
    expect(publications).toHaveLength(2)
    expect(publications[1]).toContain('portrait.mp4')
  } finally {
    await Promise.all([friend.page.close(), viewer.page.close()])
  }
})

test('P2P 分享面板保留仍合格的勾选，资格恢复不重选，断线后关闭', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const [friend, viewer] = await RoomHelper.openPair(browser)
  const disconnect = await prepareDisconnect(page)
  try {
    const { url } = await host.createRoom('甲')
    await friend.joinRoom(url, '乙', true)
    await viewer.joinRoom(url, '丙', true)
    await host.injectVideoFile(original)
    await host.openSharePicker()
    const panel = page.getByRole('dialog', { name: '分享影片' })
    const eligible = panel.getByLabel('邀请 乙')
    const target = panel.getByLabel('邀请 丙')
    await eligible.check()
    await target.check()
    await viewer.injectVideoFile(original)
    await expect(panel.getByText('已匹配')).toBeVisible()
    await expect(button(page, /邀请 1 位成员/)).toBeEnabled()
    await viewer.page.locator('.video-stage').drop({ files: replacement })
    await expect(target).toBeVisible()
    await expect(target).not.toBeChecked()
    await expect(eligible).toBeChecked()

    await disconnect()
    await expect(friend.page.getByText(/房主暂时离线/)).toBeVisible()
    await expect(panel).toBeHidden()
    await page.unroute(connection)
    await expect(friend.page.getByText(/房主暂时离线/)).toBeHidden({
      timeout: 16000,
    })
    await expect(panel).toBeHidden()
    await host.openSharePicker()
    await expect(eligible).not.toBeChecked()
    await eligible.check()
    await button(page, /邀请 1 位成员/).click()
    await expect(button(friend.page, '接受')).toBeVisible()
    await expect(button(viewer.page, '接受')).toHaveCount(0)
  } finally {
    await Promise.all([friend.page.close(), viewer.page.close()])
  }
})

test('房主原页重连保留本地待播，移交后不转给新房主，归还也不恢复旧列表', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const peer = await RoomHelper.open(browser)
  const disconnect = await prepareDisconnect(page)
  const queue = button(page, /^待播 /)
  const panel = page.getByRole('dialog', { name: '待播列表' })
  try {
    const { url } = await host.createRoom('甲')
    await peer.joinRoom(url, '乙', true)
    await page.locator('#hidden-file-input').setInputFiles(original)
    await button(page, '加入待播').click()
    await queue.click()
    await expect(panel).toContainText('small-video.mp4')

    await disconnect()
    const offline = peer.page.getByText(/房主暂时离线/)
    await expect(offline).toBeVisible()
    await expect(panel).toBeHidden()
    await page.unroute(connection)
    await expect(offline).toBeHidden({ timeout: 16000 })
    await queue.click()
    await expect(panel).toContainText('small-video.mp4')
    await button(page, '关闭').click()

    await button(page, '移交房主给乙').click()
    await button(page, '确认移交').click()
    const giveBack = button(peer.page, '移交房主给甲')
    await expect(giveBack).toBeEnabled()
    await expect(button(peer.page, /^待播 /)).toHaveCount(0)
    await giveBack.click()
    await button(peer.page, '确认移交').click()
    await expect(button(page, '移交房主给乙')).toBeEnabled()
    await expect(queue).toHaveCount(0)
    await page.locator('#hidden-file-input').setInputFiles(replacement)
    await button(page, '加入待播').click()
    await button(page, '待播 1').click()
    await expect(panel.getByRole('listitem')).toHaveText([/portrait\.mp4/])
  } finally {
    await peer.page.close()
  }
})

for (const sent of [false, true]) {
  const stage = sent ? '发布成功但通知未到' : '写入送达前'
  test(`本地换片在${stage}断线，回房按实际片源继续`, async ({
    page,
    browser,
  }) => {
    const host = new RoomHelper(page)
    const peer = await RoomHelper.open(browser)
    let cut = false
    const writes: string[] = []
    await page.routeWebSocket(connection, client => {
      const server = client.connectToServer()
      let suppress = false
      function interrupt() {
        cut = true
        void Promise.all([client.close(), server.close()])
      }
      client.onMessage(data => {
        if (typeof data === 'string' && data.includes('"publish_file"')) {
          writes.push(data)
          if (!cut && data.includes('portrait.mp4')) {
            if (!sent) return interrupt()
            // 从 B 开始屏蔽下行，避免提前收到回执。看到广播才说明服务端已切换。
            suppress = true
          }
        }
        server.send(data)
      })
      server.onMessage(data => {
        if (!suppress) return client.send(data)
        if (
          !cut &&
          String(data).includes('"media_updated"') &&
          String(data).includes('portrait.mp4')
        )
          interrupt()
      })
    })
    try {
      const { url } = await host.createRoom('甲')
      await peer.joinRoom(url, '乙', true)
      await host.injectVideoFile(original)
      const share = button(page, /分享给乙/)
      const film = peer.page.locator('.lobby-file')
      await expect(share).toBeVisible()
      await page.route(connection, route => route.abort())
      await change(page, replacement)
      const offline = peer.page.getByText(/房主暂时离线/)
      await expect(offline).toBeVisible()
      await page.unroute(connection)
      await expect(offline).toBeHidden({ timeout: 16000 })
      await expect(film).toHaveText(sent ? 'portrait.mp4' : 'small-video.mp4')
      if (!sent) {
        await expect(page.getByText(/房间仍是/)).toBeVisible()
        await expect(button(page, '放弃换片')).toBeVisible()
        expect(writes).toHaveLength(2)
        await button(page, '重新确认换片').click()
        await expect(page.getByRole('dialog')).toContainText('portrait.mp4')
        await button(page, '确认更换').click()
      }
      await expect(
        page.getByRole('heading', { name: 'portrait.mp4' }),
      ).toBeVisible()
      await expect(share).toBeVisible()
      await expect(film).toHaveText('portrait.mp4')
      expect(writes).toHaveLength(sent ? 2 : 3)
      for (const request of writes.slice(1))
        expect(request).toContain('portrait.mp4')
    } finally {
      await peer.page.close()
    }
  })
}

test('首片通知晚到，第二次确认必须等待，旧确认不能直接套用新版本', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const peer = await RoomHelper.open(browser)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker')
  })
  let writes = 0
  let release!: () => void
  await page.routeWebSocket(connection, client => {
    const server = client.connectToServer()
    const waiting: (string | Buffer)[] = []
    let delivered = false
    release = () => {
      delivered = true
      for (const data of waiting) client.send(data)
    }
    client.onMessage(data => {
      if (typeof data === 'string' && data.includes('"publish_file"')) writes++
      server.send(data)
    })
    server.onMessage(data => {
      if (!delivered && writes > 0) waiting.push(data)
      else client.send(data)
    })
  })
  try {
    const { url } = await host.createRoom('甲')
    await peer.joinRoom(url, '乙', true)
    await host.injectVideoFile(original)
    await expect(peer.page.locator('.lobby-file')).toHaveText('small-video.mp4')
    await button(page, '换片').click()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      button(page, '打开本地视频').click(),
    ])
    await chooser.setFiles(replacement)
    const confirm = button(page, '确认更换')
    await expect(confirm).toBeDisabled()
    await expect(page.getByRole('dialog')).toContainText('正在确认上一部影片')
    release()
    await expect(confirm).toBeHidden()
    await expect(button(page, /分享给乙/)).toBeVisible()
    expect(writes).toBe(1)
    await change(page, replacement)
    await expect(peer.page.locator('.lobby-file')).toHaveText('portrait.mp4')
    expect(writes).toBe(2)
  } finally {
    await peer.page.close()
  }
})

test('P2P 新房主离线时保留未另存副本，回房可继续换片', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000)
  const host = await RoomHelper.open(browser)
  const peer = new RoomHelper(page)
  const disconnect = await prepareDisconnect(page)
  try {
    const { url } = await host.createRoom('甲')
    await peer.joinRoom(url, '乙', true)
    await host.injectVideoFile(original)
    await host.shareVideo()
    await peer.acceptTransfer()
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 50000 })
    await button(host.page, '移交房主给乙').click()
    await button(host.page, '确认移交').click()
    await expect(button(page, '移交房主给甲')).toBeEnabled()
    const save = button(page, '保存视频')
    await expect(save).toBeVisible()
    const video = page.locator('video')
    const src = await video.getAttribute('src')
    await disconnect()
    await expect(page.getByText(/无法连接房间服务器/)).toBeVisible()
    await expect(button(page, '换片')).toBeDisabled()
    await page.locator('.video-stage').drop({ files: replacement })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.unroute(connection)
    await expect(button(page, '换片')).toBeEnabled({ timeout: 16000 })
    await expect(page.getByText('2/2 可播放')).toBeVisible({ timeout: 16000 })
    await expect(save).toBeEnabled()
    await expect(video).toHaveAttribute('src', src!)
    await change(page, replacement)
    await expect(host.page.locator('.lobby-file')).toHaveText('portrait.mp4')
  } finally {
    await host.page.close()
  }
})

test('房主错过换片广播，原连接只读核对最新影片，不重复发布', async ({
  page,
  browser,
}) => {
  const host = new RoomHelper(page)
  const peer = await RoomHelper.open(browser)
  let lost = false
  let writes = 0
  let checks = 0
  let connections = 0
  await page.routeWebSocket(connection, client => {
    connections++
    const server = client.connectToServer()
    client.onMessage(data => {
      if (String(data).includes('"publish_file"')) writes++
      if (String(data).includes('"request_media"')) checks++
      server.send(data)
    })
    server.onMessage(data => {
      if (
        !lost &&
        String(data).includes('"media_updated"') &&
        String(data).includes('portrait.mp4')
      ) {
        lost = true
        return
      }
      client.send(data)
    })
  })
  try {
    const { url } = await host.createRoom('甲')
    await peer.joinRoom(url, '乙', true)
    await host.injectVideoFile(original)
    await expect(button(page, /分享给乙/)).toBeVisible()
    await change(page, replacement)
    await expect(peer.page.locator('.lobby-file')).toHaveText('portrait.mp4')
    await button(page, '核对房间影片').click()
    await expect(page.locator('.stage-filename')).toContainText('portrait.mp4')
    await expect(button(page, '核对房间影片')).toBeHidden()
    await expect(button(page, /分享给乙/)).toBeVisible()
    expect({ writes, checks, connections }).toEqual({
      writes: 2,
      checks: 1,
      connections: 1,
    })
  } finally {
    await peer.page.close()
  }
})
