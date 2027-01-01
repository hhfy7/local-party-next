import { test, expect, type Page } from '@playwright/test'
import { RoomHelper } from '../fixtures/room-helper'

test.describe('Subtitle Sync', () => {
  test('Host should be able to upload subtitle and sync to Guest', async ({
    browser,
  }) => {
    // 1. Host Setup
    const hostContext = await browser.newContext()
    const hostPage = await hostContext.newPage()
    const hostRoom = new RoomHelper(hostPage)

    const { url } = await hostRoom.createRoom('HostUser')

    // 2. Inject Video & Subtitle
    const videoPath = 'e2e/test-assets/small-video.mp4'
    await hostRoom.injectVideoFile(videoPath)

    // 模拟上传字幕操作
    // 因为 input 是 hidden 的，我们需要通过 Label 触发或者直接 setInputFiles
    const srtPath = 'e2e/test-assets/test.srt'

    // 注意：input[type="file"] 是 hidden 的，通常通过 label 点击，但 playwright 可以直接操作 input
    const fileInput = hostPage.getByLabel('选择字幕文件')
    await fileInput.setInputFiles(srtPath)

    // 验证 Host 端 Video 标签是否挂载了 track
    const hostTrack = hostPage.locator('video track')
    await expect(hostTrack).toHaveAttribute('kind', 'subtitles')
    await expect(hostTrack).toHaveAttribute('src', /^blob:/)
    await expect(hostTrack).toHaveAttribute('label', 'test.srt')

    // 3. Guest Join
    const guestContext = await browser.newContext()
    const guestPage = await guestContext.newPage()
    const guestRoom = new RoomHelper(guestPage)

    await guestRoom.joinRoom(url, 'GuestUser', true)

    // Guest 也必须注入视频才能看到播放器
    await guestRoom.injectVideoFile(videoPath)

    const guestTrack = guestPage.locator('video track')
    await expect(guestTrack).toHaveAttribute('kind', 'subtitles')
    await expect(guestTrack).toHaveAttribute('src', /^blob:/)

    // 验证 Guest 端的字幕内容是否正确同步
    await expect(async () => {
      const guestCues = await guestPage.evaluate(() => {
        const video = document.querySelector('video')
        const track = video?.textTracks[0]
        // 必须设置 mode 才能读取 cues
        if (track) track.mode = 'showing'

        if (!track?.cues || track.cues.length === 0) return null

        // 返回第一条字幕的文本
        return {
          text: (track.cues[0] as VTTCue).text,
          startTime: (track.cues[0] as VTTCue).startTime,
          endTime: (track.cues[0] as VTTCue).endTime,
        }
      })

      // 我们的 test.srt 第一条是:
      // 00:00:01,000 --> 00:00:03,000
      // Hello World\n你好，世界

      expect(guestCues).not.toBeNull()
      expect(guestCues?.startTime).toBe(1)
      expect(guestCues?.endTime).toBe(3)
      // WebVTT 解析后换行符可能不同，主要验证包含核心文本
      expect(guestCues?.text).toContain('Hello World')
      expect(guestCues?.text).toContain('你好，世界')
    }).toPass()

    // 4. Verify Subtitle Content (Advanced)
    // 验证字幕内容确实被解析了
    await expect(async () => {
      const cueCount = await hostPage.evaluate(() => {
        const video = document.querySelector('video')
        const track = video?.textTracks[0]
        return track?.cues ? track.cues.length : 0
      })
      expect(cueCount).toBeGreaterThan(0)
    }).toPass()

    // 5. Verify Sync Logic (Optional but requested)
    // 验证跳转后字幕时间轴是否匹配 (逻辑上 video.currentTime 变了，native player 就会显示对应字幕)
    // 这里我们只验证“跳转”动作本身没有报错，且字幕 track 依然存在
    await hostPage
      .getByRole('region', { name: '视频播放器' })
      .press('ArrowRight')
    await expect(hostTrack).toBeAttached()
  })
})

test('首页晚加入取得既有字幕，房主换片自动清除旧字幕', async ({ browser }) => {
  const host = await browser.newPage()
  const member = await browser.newPage()
  try {
    const helper = new RoomHelper(host)
    const { roomId } = await helper.createRoom('房主')
    await helper.injectVideoFile('e2e/test-assets/small-video.mp4')
    await host
      .getByLabel('选择字幕文件')
      .setInputFiles('e2e/test-assets/test.srt')
    await expect(host.locator('video track')).toHaveAttribute('src', /^blob:/)
    await member.goto('/')
    await member.getByRole('button', { name: '加入房间', exact: true }).click()
    await member.getByLabel('你的昵称').fill('成员')
    await member.getByLabel('房间号或邀请链接').fill(roomId)
    await member.getByRole('button', { name: '进入房间', exact: true }).click()
    await expect(
      member.getByRole('textbox', { name: '聊天消息' }),
    ).toBeVisible()
    await new RoomHelper(member).injectVideoFile(
      'e2e/test-assets/small-video.mp4',
    )
    await expect(member.locator('video track')).toHaveAttribute('src', /^blob:/)
    const { readFile } = await import('node:fs/promises')
    const original = await readFile('e2e/test-assets/small-video.mp4')
    const nextFilm = {
      name: 'next.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.concat([
        original,
        Buffer.from([0, 0, 0, 9, 102, 114, 101, 101, 1]),
      ]),
    }
    await host.locator('#hidden-file-input').setInputFiles(nextFilm)
    await host.getByRole('button', { name: /^确认(打开|更换)$/ }).click()
    await expect(host.locator('video track')).toHaveCount(0)
    await expect(member.locator('video track')).toHaveCount(0)
    await member.reload()
    const late = await browser.newPage()
    try {
      await new RoomHelper(late).joinRoom(host.url(), '迟到成员', true)
      for (const peer of [member, late]) {
        await peer.locator('#hidden-file-input').setInputFiles(nextFilm)
        await expect(peer.locator('video')).toBeVisible()
        await expect(peer.locator('video track')).toHaveCount(0)
      }
      await host.getByLabel('选择字幕文件').setInputFiles({
        name: 'B.srt',
        mimeType: 'application/x-subrip',
        buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\n第二部影片\n'),
      })
      for (const peer of [host, member, late]) {
        await expect(peer.locator('video track')).toHaveAttribute(
          'src',
          /^blob:/,
        )
        const text = await peer
          .locator('video track')
          .evaluate(async (track: HTMLTrackElement) =>
            (await fetch(track.src)).text(),
          )
        expect(text).toContain('第二部影片')
      }
    } finally {
      await late.close()
    }
  } finally {
    await Promise.all([host.close(), member.close()])
  }
})

test('ASS 双语对白在晚加入成员的当前帧显示，个人开关独立，失败保留旧轨', async ({
  page,
  browser,
}) => {
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    const host = new RoomHelper(page)
    const { url } = await host.createRoom('房主')
    const video = 'e2e/test-assets/small-video.mp4'
    await host.injectVideoFile(video)
    const source = String.raw`[Script Info]
ScriptType: v4.00+
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:05.12,0:00:09.50,Default,,0,0,0,,{\an8}你好, 世界\NHello, world`
    await page.getByLabel('选择字幕文件').setInputFiles({
      name: '双语.ASS',
      mimeType: 'text/plain',
      buffer: Buffer.from('\uFEFF' + source, 'utf16le'),
    })
    await expect(page.locator('video track')).toHaveAttribute(
      'label',
      '双语.ASS',
    )
    const member = new RoomHelper(guest)
    await member.joinRoom(url, '成员', true)
    await member.injectVideoFile(video)
    await page.getByRole('region', { name: '视频播放器' }).press('ArrowRight')
    await page.getByRole('button', { name: '播放', exact: true }).click()
    for (const p of [page, guest]) {
      await expect
        .poll(() =>
          p.locator('video').evaluate((v: HTMLVideoElement) => {
            const cue = v.textTracks[0]?.activeCues?.[0] as VTTCue | undefined
            return cue && [cue.startTime, cue.endTime, cue.line, cue.text]
          }),
        )
        .toEqual([5.12, 9.5, 5, '你好, 世界\nHello, world'])
    }
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    for (const p of [page, guest]) {
      const controls = p.getByRole('group', { name: '播放控制' })
      const captions = p.getByRole('button', { name: '显示字幕' })
      await captions.hover()
      const bar = (await controls.boundingBox())!
      const movie = (await p.locator('video').boundingBox())!
      expect(movie.y + movie.height).toBeLessThanOrEqual(bar.y + 1)
    }
    await guest.getByRole('button', { name: '显示字幕' }).click()
    await expect(
      guest.getByRole('button', { name: '显示字幕' }),
    ).toHaveAttribute('aria-pressed', 'false')
    await expect(
      page.getByRole('button', { name: '显示字幕' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await page.getByLabel('选择字幕文件').setInputFiles({
      name: 'empty.ass',
      mimeType: 'text/plain',
      buffer: Buffer.from('[Events]\n'),
    })
    await expect(page.getByText('字幕没有可用的对白')).toBeVisible()
    await expect(page.locator('video track')).toHaveAttribute(
      'label',
      '双语.ASS',
    )
    await expect(guest.locator('video track')).toHaveAttribute(
      'label',
      '双语.ASS',
    )
  } finally {
    await guest.close()
  }
})

test('VTT 首句混入文件头且时间损坏，房主、成员和晚加入者保留完整原轨', async ({
  page,
  browser,
}) => {
  const member = await browser.newPage()
  const late = await browser.newPage()
  try {
    const video = 'e2e/test-assets/small-video.mp4'
    const host = new RoomHelper(page)
    const { url } = await host.createRoom('字幕房主')
    await host.injectVideoFile(video)
    const join = async (viewer: Page, name: string) => {
      const room = new RoomHelper(viewer)
      await room.joinRoom(url, name, true)
      await room.injectVideoFile(video)
    }
    const upload = (name: string, text: string) =>
      page.getByLabel('选择字幕文件').setInputFiles({
        name,
        mimeType: 'text/vtt',
        buffer: Buffer.from(text),
      })
    const expectOriginal = async (viewer: Page) => {
      const track = viewer.locator('video track')
      await expect(track).toHaveAttribute('label', '原轨.vtt')
      await expect
        .poll(() =>
          track.evaluate((el: HTMLTrackElement) =>
            Array.from(el.track.cues ?? [], cue => [
              cue.startTime,
              cue.endTime,
              (cue as VTTCue).text,
            ]),
          ),
        )
        .toEqual([
          [1, 3, '第一句'],
          [4, 7, '第二句'],
        ])
    }
    await join(member, '成员')
    const cues =
      '00:00:01.000 --> 00:00:03.000\n第一句\n\n00:00:04.000 --> 00:00:07.000\n第二句'
    await upload(
      '原轨.vtt',
      [
        'WEBVTT - 说明\nLanguage: zh',
        'STYLE\n::cue { color: white }',
        'REGION\nid:bottom\nwidth:90%',
        'NOTE 备注',
        cues,
      ].join('\n\n'),
    )
    await Promise.all([expectOriginal(page), expectOriginal(member)])
    await upload('损坏.vtt', 'WEBVTT\n' + cues.replace('01.000', 'xx.000'))
    await expect(page.getByText('字幕第 2 行前缺少空行')).toBeVisible()
    await join(late, '晚加入')
    await Promise.all([page, member, late].map(expectOriginal))
  } finally {
    await Promise.all([member.close(), late.close()])
  }
})

test('P2-02 SRT 双空格箭头的两句都能显示，混入损坏时段时两端保留原轨', async ({
  page,
  browser,
}) => {
  const member = await browser.newPage()
  try {
    const host = new RoomHelper(page)
    const { url } = await host.createRoom('字幕房主')
    const guest = new RoomHelper(member)
    await guest.joinRoom(url, '成员', true)
    for (const viewer of [host, guest])
      await viewer.injectVideoFile('e2e/test-assets/small-video.mp4')
    const upload = async (name: string, timing: string) =>
      page.getByLabel('选择字幕文件').setInputFiles({
        name,
        mimeType: 'application/x-subrip',
        buffer: Buffer.from(
          [
            '\uFEFF1',
            '00:00:01,000 --> 00:00:03,000',
            '第一句',
            '',
            '2',
            timing,
            '第二句',
          ].join('\r\n'),
        ),
      })
    await upload('完整.srt', '00:00:04,000  -->  00:00:07,000')
    const tracks = [page, member].map(p => p.locator('video track'))
    for (const track of tracks) {
      await expect(track).toHaveAttribute('label', '完整.srt')
      await expect
        .poll(() =>
          track.evaluate((el: HTMLTrackElement) => el.track.cues?.length),
        )
        .toBe(2)
    }
    const before = await Promise.all(
      tracks.map(track => track.getAttribute('src')),
    )
    await upload('损坏.srt', '00:00:04,000  -->  bad')
    await expect(page.getByText(/字幕第 6 行的时间无效/)).toBeVisible()
    expect(
      await Promise.all(tracks.map(track => track.getAttribute('src'))),
    ).toEqual(before)
    for (const [time, text] of [
      [2, '第一句'],
      [5, '第二句'],
    ] as const) {
      await page.locator('video').evaluate((video: HTMLVideoElement, time) => {
        video.currentTime = time
      }, time)
      for (const track of tracks)
        await expect
          .poll(() =>
            track.evaluate(
              (el: HTMLTrackElement) =>
                (el.track.activeCues?.[0] as VTTCue | undefined)?.text,
            ),
          )
          .toEqual(text)
    }
  } finally {
    await member.close()
  }
})

test('大字幕只广播版本，匹配后分块取回原文，晚加入不携带正文', async ({
  page,
  browser,
}) => {
  const guest = await browser.newPage()
  let hostPulls = 0
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      if (String(payload).includes('"read_subtitle"')) hostPulls++
    })
  })
  const pulls: string[] = []
  const packets: number[] = []
  guest.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      if (String(payload).includes('"read_subtitle"'))
        pulls.push(String(payload))
    })
    socket.on('framereceived', ({ payload }) =>
      packets.push(Buffer.byteLength(payload)),
    )
  })
  try {
    const film = 'e2e/test-assets/small-video.mp4'
    const host = new RoomHelper(page)
    const { url } = await host.createRoom('房主')
    await host.injectVideoFile(film)
    const time = (second: number) =>
      new Date(second * 1000).toISOString().slice(11, 23)
    const count = 5000
    const content =
      'WEBVTT\n\n' +
      Array.from(
        { length: count },
        (_, i) =>
          time(i) +
          ' --> ' +
          time(i + 1) +
          '\n双语字幕校验段落 ' +
          i +
          ' · Subtitle number ' +
          i +
          '\n\n',
      ).join('')
    expect(Buffer.byteLength(content)).toBeGreaterThan(400000)
    await page.getByLabel('选择字幕文件').setInputFiles({
      name: '大字幕.vtt',
      mimeType: 'text/vtt',
      buffer: Buffer.from(content),
    })
    await expect(page.locator('video track')).toHaveAttribute(
      'label',
      '大字幕.vtt',
    )
    const member = new RoomHelper(guest)
    await member.joinRoom(url, '晚加入', true)
    await expect(guest.getByText(/房主上传了字幕/)).toBeVisible()
    expect(pulls).toHaveLength(0)
    await member.injectVideoFile(film)
    await expect
      .poll(() =>
        guest
          .locator('video track')
          .evaluate((t: HTMLTrackElement) => t.track.cues?.length),
      )
      .toBe(count)
    expect(hostPulls).toBe(0)
    expect(pulls.length).toBeGreaterThan(1)
    expect(pulls.length).toBeLessThan(50)
    expect(Math.max(...packets)).toBeLessThanOrEqual(4096)
    const loaded = await guest
      .locator('video track')
      .evaluate((t: HTMLTrackElement) => fetch(t.src).then(r => r.text()))
    expect(loaded.trim()).toBe(content.trim())
  } finally {
    await guest.close()
  }
})
