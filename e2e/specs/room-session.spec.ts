import { expect, test, type Page } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

async function openHome(page: Page, username: string) {
  await page.goto('/')
  await page.getByLabel('你的昵称').fill(username)
}

async function enterFromHome(page: Page, roomId: string) {
  await page.getByRole('button', { name: '加入房间', exact: true }).click()
  await page.getByLabel('房间号或邀请链接').fill(roomId)
  await page.getByRole('button', { name: '进入房间', exact: true }).click()
}

for (const stage of ['预确认', '最终回执']) {
  test(
    'P1-04 ' +
      stage +
      ' 下行延迟 8.45 秒，放弃的请求不占座、不落盘、不误退后来加入的房间',
    async ({ page, browser }) => {
      const guest = await browser.newPage()
      try {
        let upgraded = false
        let delayed = false
        let delivered = false
        await guest.routeWebSocket(/\/socket\.io\//, ws => {
          const server = ws.connectToServer()
          ws.onMessage(packet => {
            if (packet === '5') upgraded = true
            server.send(packet)
          })
          server.onMessage(packet => {
            const selected =
              typeof packet === 'string' &&
              (stage === '预确认'
                ? packet.includes('"confirm_room"')
                : packet.startsWith('43') && packet.includes('"instanceId"'))
            if (!delayed && selected) {
              delayed = true
              setTimeout(() => {
                ws.send(packet)
                delivered = true
              }, 8450)
            } else ws.send(packet)
          })
        })
        const [{ roomId, url }] = await Promise.all([
          new RoomHelper(page).createRoom('放映员'),
          openHome(guest, '迟到的访客'),
        ])
        await expect.poll(() => upgraded).toBe(true)
        await enterFromHome(guest, roomId)
        await expect.poll(() => delayed).toBe(true)
        const member = page.getByText('迟到的访客', { exact: true }).first()
        if (stage === '最终回执') await expect(member).toBeVisible()
        await expect(guest.getByRole('alert')).toContainText('连接超时', {
          timeout: 10000,
        })
        await expect(guest).toHaveURL(/\/$/)
        await expect(member).toBeHidden()
        expect(
          await guest.evaluate(() => localStorage.getItem('last_visited_room')),
        ).toBeNull()
        await guest
          .getByRole('button', { name: '进入房间', exact: true })
          .click()
        await expect(
          guest.getByRole('button', { name: '离开房间' }),
        ).toBeVisible()
        await expect.poll(() => delivered).toBe(true)
        await expect(guest).toHaveURL(url)
        await expect(member).toBeVisible()
      } finally {
        await guest.close()
      }
    },
  )
}

test('@release @quick P1-04 入房快照已保存，发送最终确认时断线，重连只恢复一个席位', async ({
  page,
  browser,
}) => {
  const guest = await browser.newPage()
  let upgraded = false
  let dropped = false
  try {
    await guest.routeWebSocket(/\/socket\.io\//, client => {
      const server = client.connectToServer()
      client.onMessage(packet => {
        if (packet === '5') upgraded = true
        if (
          !dropped &&
          typeof packet === 'string' &&
          packet.startsWith('42["room_received"')
        ) {
          dropped = true
          void Promise.all([client.close(), server.close()])
          return
        }
        server.send(packet)
      })
    })
    const [{ roomId }] = await Promise.all([
      new RoomHelper(page).createRoom('放映员'),
      openHome(guest, '来宾'),
    ])
    await expect.poll(() => upgraded).toBe(true)
    await enterFromHome(guest, roomId)
    await expect.poll(() => dropped).toBe(true)
    const member = page.getByRole('article', { name: '来宾' })
    await expect(member).toHaveCount(0)
    await expect(member).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('article')).toHaveCount(2)
    await expect(guest.getByRole('button', { name: '离开房间' })).toBeVisible()
    await guest.getByRole('button', { name: '离开房间' }).click()
    await expect(member).toHaveCount(0)
  } finally {
    await guest.close()
  }
})

test('P1-05 从首页创建和加入各两轮，点击一次只离开一次', async ({
  page,
  browser,
}) => {
  const guest = await browser.newPage()
  try {
    const members = [page, guest]
    const traffic = await Promise.all(
      members.map(async (member, index) => {
        const events: string[] = []
        let ready = false
        await member.routeWebSocket(/\/socket\.io\//, ws => {
          const server = ws.connectToServer()
          ws.onMessage(packet => {
            if (packet === '5') ready = true
            if (typeof packet === 'string') {
              const event = packet.match(
                /^42\d*\["(create_room|join_room|leave_room)"/,
              )
              if (event?.[1]) events.push(event[1])
            }
            server.send(packet)
          })
        })
        await openHome(member, index ? '来宾' : '放映员')
        await expect.poll(() => ready).toBe(true)
        return events
      }),
    )
    for (let round = 1; round <= 2; round++) {
      await page.getByRole('button', { name: '创建并进入' }).click()
      await expect(page.getByRole('button', { name: '离开房间' })).toBeVisible()
      const roomId = new URL(page.url()).pathname.slice(-5)
      await enterFromHome(guest, roomId)
      const row = page.getByText('来宾', { exact: true }).first()
      await expect(row).toBeVisible()
      await guest.getByRole('button', { name: '离开房间' }).click()
      await expect(row).toBeHidden()
      await page.getByRole('button', { name: '离开房间' }).click()
      for (const member of members)
        await expect(
          member.getByRole('button', { name: '创建并进入' }),
        ).toBeVisible()
      for (const [index, events] of traffic.entries())
        await expect
          .poll(() => events.slice())
          .toEqual(
            Array.from({ length: round }, () => [
              index ? 'join_room' : 'create_room',
              'leave_room',
            ]).flat(),
          )
    }
  } finally {
    await guest.close()
  }
})

for (const operation of [
  'getItem',
  'setItem',
  'removeItem',
  'quota',
] as const) {
  test(
    'P2-05 首页与邀请页存储受限 ' + operation + '，当次会话可用并说明限制',
    async ({ page, browser }) => {
      const guest = await browser.newPage()
      const errors: string[] = []
      try {
        for (const member of [page, guest]) {
          member.on('pageerror', error => errors.push(error.message))
          await member.addInitScript(method => {
            if (method === 'removeItem')
              localStorage.setItem(
                'lp_username',
                '{"value":"已过期","expiresAt":0}',
              )
            const key = method === 'quota' ? 'setItem' : method
            const original = Storage.prototype[key]
            Object.defineProperty(Storage.prototype, key, {
              configurable: true,
              value: function (this: Storage, ...args: string[]) {
                if (this === localStorage)
                  throw new DOMException(
                    '受限',
                    method === 'quota' ? 'QuotaExceededError' : 'SecurityError',
                  )
                return Reflect.apply(original, this, args)
              },
            })
          }, operation)
        }
        const { url } = await new RoomHelper(page).createRoom('放映员')
        await expect(page.getByText(/浏览器存储受限/)).toBeVisible()
        await new RoomHelper(guest).joinRoom(url, '来宾', true)
        await expect(guest.getByText(/浏览器存储受限/)).toBeVisible()
        await expect(
          page.getByText('来宾', { exact: true }).first(),
        ).toBeVisible()
        await guest.getByRole('button', { name: '离开房间' }).click()
        await expect(guest.getByLabel('你的昵称')).toHaveValue('来宾')
        await guest.getByRole('button', { name: /回到房间/ }).click()
        await expect(
          guest.getByRole('button', { name: '离开房间' }),
        ).toBeVisible()
        expect(errors).toEqual([])
      } finally {
        await guest.close()
      }
    },
  )
}

test('P2-05 密码房恢复时配额耗尽，保留可用的已存凭据和房主身份', async ({
  page,
}) => {
  await openHome(page, '放映员')
  await page.getByRole('button', { name: /房间名和密码/ }).click()
  await page.getByLabel('房间密码', { exact: true }).fill('8765')
  await page.getByRole('button', { name: '创建并进入' }).click()
  const leave = page.getByRole('button', { name: '离开房间' })
  await expect(leave).toBeVisible()
  const key = 'lp_room_session_' + new URL(page.url()).pathname.slice(-5)
  const saved = await page.evaluate(k => localStorage.getItem(k), key)
  expect(saved).toBeTruthy()
  await page.addInitScript(() => {
    if (sessionStorage.getItem('quota-tested')) return
    sessionStorage.setItem('quota-tested', 'true')
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage)
        throw new DOMException('配额已满', 'QuotaExceededError')
      set.call(this, key, value)
    }
  })
  await page.reload()
  await expect(leave).toBeVisible()
  await expect(page.getByText(/浏览器存储受限/)).toBeVisible()
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe(saved)
  await page.reload()
  await expect(leave).toBeVisible()
  await expect(page.getByRole('article', { name: '放映员' })).toContainText(
    '房主',
  )
  expect(await page.evaluate(k => localStorage.getItem(k), key)).not.toBe(saved)
})

test('首页过滤同号旧场次，确认可回的入口在断线时撤下，切回前台跳过挂起的握手', async ({
  page,
}) => {
  test.setTimeout(60000)
  const connection = /\/socket\.io\//
  let close!: () => Promise<void>
  await page.routeWebSocket(connection, client => {
    const server = client.connectToServer()
    close = async () => {
      await Promise.all([client.close(), server.close()])
    }
  })
  const { roomId, url } = await new RoomHelper(page).createRoom('原房主')
  const invite = page.getByRole('button', { name: '邀请朋友' })
  await expect(invite).toBeVisible({ timeout: 15000 })
  await page.goBack()
  const back = page.getByRole('button', { name: '回到房间 ' + roomId })
  await expect(back).toBeVisible()
  let attempts = 0
  await page.route(connection, route => {
    if (!route.request().url().includes('sid=') && ++attempts === 1) return
    return route.continue()
  })
  await close()
  await expect(page.getByText(/无法连接房间服务器/)).toBeVisible()
  await expect(back).toHaveCount(0)
  await expect.poll(() => attempts).toBe(1)
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
  })
  await expect(back).toBeVisible({ timeout: 6000 })
  expect(attempts).toBe(2)
  await back.click()
  await expect(invite).toBeVisible()
  await expect(page).toHaveURL(url)
  await page.goBack()
  await expect(back).toBeVisible()
  await page.evaluate(id => {
    const key = 'lp_room_session_' + id
    const previous = JSON.parse(localStorage.getItem(key)!)
    localStorage.setItem(
      key,
      JSON.stringify({ ...previous, instanceId: 'old' }),
    )
  }, roomId)
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('last_visited_room')))
    .toBeNull()
  await expect(back).toHaveCount(0)
  await expect(page.getByText('原场次已结束')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '创建并进入' })).toBeEnabled()
})

test('房间页切回时发现静默断线，自动恢复原场次，健康连接不重建', async ({
  page,
}) => {
  test.setTimeout(60000)
  let mute = false
  let connections = 0
  let upgraded = false
  let probes = 0
  await page.routeWebSocket(/\/socket\.io\//, client => {
    const server = client.connectToServer()
    const first = ++connections === 1
    client.onMessage(packet => {
      if (packet === '5') upgraded = true
      if (typeof packet === 'string' && packet.includes('"measure_latency"'))
        probes++
      if (!first || !mute) server.send(packet)
    })
    server.onMessage(packet => {
      if (!first || !mute) client.send(packet)
    })
  })
  const { roomId, url } = await new RoomHelper(page).createRoom('前台恢复')
  const invite = page.getByRole('button', { name: '邀请朋友' })
  await expect(invite).toBeVisible({ timeout: 15000 })
  await expect.poll(() => upgraded).toBe(true)
  const session = () =>
    page.evaluate(id => localStorage.getItem('lp_room_session_' + id), roomId)
  const before = await session()
  expect(before).toBeTruthy()
  const wake = () =>
    page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const previous = probes
  await wake()
  await expect.poll(() => probes).toBeGreaterThan(previous)
  expect(connections).toBe(1)
  await page.waitForTimeout(1100)
  mute = true
  await wake()
  await expect.poll(() => connections, { timeout: 9000 }).toBe(2)
  await expect
    .poll(async () => {
      const value = await session()
      return !!value && value !== before
    })
    .toBe(true)
  await expect(page).toHaveURL(url)
  await expect(invite).toBeEnabled()
  await expect(page.getByText(/无法连接房间服务器/)).toHaveCount(0)
})
